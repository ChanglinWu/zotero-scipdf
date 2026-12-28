import { getString } from "../utils/locale";
import { Utils } from "../utils/utils";
import { CustomResolverManager } from "./CustomResolverManager";

class PDFNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfNotFoundError";
    Object.setPrototypeOf(this, PDFNotFoundError.prototype);
  }
}

class BlockedMirrorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedMirrorError";
    Object.setPrototypeOf(this, BlockedMirrorError.prototype);
  }
}

export class SciHubFetcher {
  private static readonly pdfNotAvailableRegexes = [
    /Please try to search again using DOI/im,
    /статья не найдена в базе/im,
  ];

  // Current mirrors use `<div class="pdf"><iframe src="...">`, older ones used
  // `<iframe id="pdf" src="...">`. Try the specific selectors in order so an
  // unrelated iframe on the page cannot shadow the PDF iframe.
  private static readonly pdfSelectors = [
    "#pdf[src]",
    "#pdf",
    "div.pdf iframe[src]",
    ".pdf iframe[src]",
    "iframe[src]",
  ];

  private static readonly blockedPageRegexes = [
    /challenges\.cloudflare\.com\/turnstile/im,
    /cf-turnstile/im,
    /Verification\s*[-–]\s*Sci-Hub/im,
    /Altcha/im,
    /проверка на робота/im,
    /DDoS-Guard/im,
    /Just a moment\.\.\./im,
    /Attention Required!.*Cloudflare/im,
    /captcha/im,
    /Access denied/im,
  ];

  static async updateItems(
    items: Zotero.Item[],
    skipIfExistPDF: boolean = true,
  ) {
    const filtered: Zotero.Item[] = [];
    for (const item of items) {
      if (!item.isRegularItem()) {
        continue;
      }
      if (!skipIfExistPDF) {
        filtered.push(item);
        continue;
      }
      const attachment = await item.getBestAttachment();
      if (!attachment || !attachment.isPDFAttachment()) {
        filtered.push(item);
      }
    }

    if (filtered.length <= 0) {
      return;
    }

    const state = {
      cancelled: false,
      cancelRequest: undefined as (() => void) | undefined,
    };
    // Do not retry a throttled or bot-blocked host again in this batch.
    const throttledHosts = new Set<string>();
    const blockedHosts = new Set<string>();
    for (const [itemIndex, item] of filtered.entries()) {
      if (state.cancelled) break;
      const scihubUrls = await this.buildSciHubURLs(item);
      if (!scihubUrls.length) {
        Utils.showPopWin(
          getString("popwin-doimissing"),
          item.getDisplayTitle(),
          "fail",
        );
        continue;
      }
      const win = Utils.showPopWin(
        getString("popwin-fetching"),
        item.getDisplayTitle(),
        "default",
        0,
      );
      win.addDescription(getString("popwin-cancelhint"));
      const close = win.win.close.bind(win.win);
      // Zotero's close-on-click calls this method. Programmatic cleanup uses close directly.
      win.win.close = () => {
        state.cancelled = true;
        state.cancelRequest?.();
        close();
      };
      let success = false;
      let allNotFound = true;
      let lastReason = "";
      try {
        for (const [mirrorIndex, scihubUrl] of scihubUrls.entries()) {
          if (state.cancelled) break;
          if (throttledHosts.has(scihubUrl.host) || blockedHosts.has(scihubUrl.host)) {
            allNotFound = false;
            continue;
          }
          win.changeLine({
            text: getString("popwin-fetchprogress", {
              args: {
                item: itemIndex + 1,
                items: filtered.length,
                mirror: mirrorIndex + 1,
                mirrors: scihubUrls.length,
                host: scihubUrl.host,
                title: item.getDisplayTitle(),
              },
            }),
            progress: (mirrorIndex / scihubUrls.length) * 100,
          });
          try {
            await this.fetchPDF(scihubUrl, item, state);
            success = !state.cancelled;
            break;
          } catch (error) {
            if (state.cancelled) break;
            const status = (error as { status?: number } | null)?.status;
            if (status === 429 || status === 503) {
              throttledHosts.add(scihubUrl.host);
            }
            if (error instanceof BlockedMirrorError || status === 403) {
              blockedHosts.add(scihubUrl.host);
            }
            allNotFound &&= error instanceof PDFNotFoundError;
            const message = error instanceof Error ? error.message : String(error);
            lastReason = `${scihubUrl.host}: ${message}`;
            Zotero.debug(`[Sci-PDF] ${scihubUrl.href}: ${message}`);
          } finally {
            state.cancelRequest = undefined;
          }
        }
      } finally {
        win.win.close = close;
        close();
      }
      if (state.cancelled) {
        Utils.showPopWin(getString("popwin-cancelled"), item.getDisplayTitle());
        break;
      }
      const title = getString(
        success
          ? "popwin-fetchsuccess"
          : allNotFound
            ? "popwin-pdfnotavaliable"
            : "popwin-fetchfailed",
      );
      const message = success || !lastReason
        ? item.getDisplayTitle()
        : `${item.getDisplayTitle()}\n${lastReason}`;
      Utils.showPopWin(
        title,
        message,
        success ? "success" : "fail",
        success ? 5000 : 8000,
      );
    }
  }

  private static async buildSciHubURLs(item: Zotero.Item): Promise<URL[]> {
    const dois = await Utils.extractDOIs(item);
    const baseURLs = this.baseSciHubURLs;
    const urls: URL[] = [];
    for (const doi of dois) {
      for (const base of baseURLs) {
        try {
          urls.push(new URL(doi, base));
        } catch {
          // skip invalid URLs
        }
      }
    }
    return urls;
  }

  private static get baseSciHubURLs(): string[] {
    const resolvers = CustomResolverManager.shared.customResolvers;
    if (resolvers.length <= 0) {
      return ["https://sci-net.xyz/"];
    }
    return resolvers.map((r) => {
      // resolver.url is like "https://sci-net.xyz/{doi}", extract the base
      return r.url.replace(/\{doi\}.*$/, "");
    });
  }

  private static getRawPDFUrl(doc?: Document | null): string | null {
    if (!doc) return null;
    for (const selector of this.pdfSelectors) {
      try {
        const elem = doc.querySelector(selector) as HTMLElement | null;
        if (typeof elem?.getAttribute !== "function") continue;
        const value = elem.getAttribute("src");
        if (value && value.trim()) return value.trim();
      } catch {
        // ignore unsupported selectors
      }
    }
    return null;
  }

  private static async fetchPDF(
    scihubUrl: URL,
    item: Zotero.Item,
    state: { cancelled: boolean; cancelRequest?: () => void },
  ) {
    const xhr = await Zotero.HTTP.request("GET", scihubUrl.href, {
      responseType: "document",
      timeout: 15000,
      errorDelayMax: 0,
      // Handle status codes ourselves, avoiding automatic Retry-After waits on Z7 too.
      successCodes: false,
      cancellerReceiver: (cancel: () => void) => {
        state.cancelRequest = cancel;
        if (state.cancelled) cancel();
      },
      headers: {
        "User-Agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 11_3_1 like Mac OS X) AppleWebKit/603.1.30 (KHTML, like Gecko) Version/10.0 Mobile/14E304 Safari/602.1",
      },
    });
    state.cancelRequest = undefined;
    if (state.cancelled) return;
    if (xhr.status === 403) {
      throw Object.assign(
        new BlockedMirrorError("HTTP 403 Forbidden (反爬或代理出口被封)"),
        { status: 403 },
      );
    }
    if (xhr.status !== 200) {
      throw Object.assign(new Error(`HTTP ${xhr.status} ${xhr.statusText}`), {
        status: xhr.status,
      });
    }
    const rawPDFUrl = this.getRawPDFUrl(xhr.responseXML);
    const body = xhr.responseXML?.querySelector("body");
    const html = String(
      (body as HTMLElement | null)?.innerHTML
        || (xhr.responseXML as unknown as HTMLElement | null)?.innerHTML
        || "",
    );

    if (rawPDFUrl) {
      // new URL() handles absolute, protocol-relative, root-relative,
      // and relative paths correctly using scihubUrl as the base.
      const pdfUrl = new URL(rawPDFUrl, scihubUrl.href);
      pdfUrl.protocol = "https:";
      await Utils.attachRemotePDF(pdfUrl, item);
    } else if (this.blockedPageRegexes.some((regex) => regex.test(html))) {
      ztoolkit.log(`scihub: human verification required at "${scihubUrl}"`);
      throw new BlockedMirrorError("触发人机验证，请在浏览器中打开该镜像完成验证");
    } else if (this.pdfNotAvailable(body)) {
      ztoolkit.log(`scihub: PDF is not available at the moment "${scihubUrl}"`);
      throw new PDFNotFoundError(`PDF is not available: ${scihubUrl}`);
    } else {
      ztoolkit.log(`scihub: failed to fetch PDF from "${scihubUrl}"`);
      throw new Error(xhr.statusText || "页面未包含 PDF 链接");
    }
  }

  private static pdfNotAvailable(body?: Element | null): boolean {
    const innerHTML = (body as HTMLElement)?.innerHTML as string | undefined;
    if (!innerHTML || innerHTML.trim() === "") {
      return true;
    }
    return this.pdfNotAvailableRegexes.some((regex) => regex.test(innerHTML));
  }
}
