import { getString } from "../utils/locale";
import { config } from "../../package.json";
import { AttachmentSaveError, Utils } from "../utils/utils";
import { isValidResolverURL } from "./CustomResolver";
import { CustomResolverManager } from "./CustomResolverManager";

interface FetchState {
  cancelled: boolean;
  cancelRequest?: () => void;
}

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

  private static readonly activeStates = new Set<FetchState>();
  private static readonly activeItemIDs = new Set<number>();

  // Called when the plugin shuts down.
  static cancelAll() {
    for (const state of this.activeStates) {
      state.cancelled = true;
      state.cancelRequest?.();
    }
  }

  static async updateItems(
    items: Zotero.Item[],
    skipIfExistPDF: boolean = true,
  ) {
    const state: FetchState = { cancelled: false };
    const claimed: Zotero.Item[] = [];
    this.activeStates.add(state);
    try {
      let withPDF = 0;
      let readOnly = 0;
      for (const item of items) {
        if (!item.isRegularItem() || this.activeItemIDs.has(item.id)) continue;
        const library = Zotero.Libraries.get(item.libraryID);
        if (!library || !library.editable || !library.filesEditable) {
          readOnly++;
          continue;
        }
        this.activeItemIDs.add(item.id);
        claimed.push(item);
      }
      const pending: Zotero.Item[] = [];
      for (const item of claimed) {
        if (
          skipIfExistPDF &&
          (await item.getBestAttachments()).some((a) => a.isPDFAttachment())
        ) {
          withPDF++;
        } else {
          pending.push(item);
        }
      }
      for (const [key, count] of [
        ["popwin-skippedpdf", withPDF],
        ["popwin-readonly", readOnly],
      ] as const) {
        if (count) {
          Utils.showPopWin(
            config.addonName,
            getString(key, { args: { count } }),
            "default",
          );
        }
      }
      if (pending.length) await this.fetchItems(pending, state);
    } finally {
      this.activeStates.delete(state);
      for (const item of claimed) this.activeItemIDs.delete(item.id);
    }
  }

  private static async fetchItems(filtered: Zotero.Item[], state: FetchState) {
    const templates = this.urlTemplates;
    if (!templates.length) {
      Utils.showPopWin(config.addonName, getString("popwin-nomirror"), "fail");
      return;
    }
    // Do not retry a throttled or bot-blocked host again in this batch.
    const throttledHosts = new Set<string>();
    const blockedHosts = new Set<string>();
    for (const [itemIndex, item] of filtered.entries()) {
      if (state.cancelled) break;
      const scihubUrls = await this.buildSciHubURLs(item, templates);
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
            success = await this.fetchPDF(scihubUrl, item, state);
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
            if (error instanceof AttachmentSaveError) {
              lastReason = message;
              break;
            }
          } finally {
            state.cancelRequest = undefined;
          }
        }
      } finally {
        win.win.close = close;
        close();
      }
      if (state.cancelled && !success) {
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

  private static async buildSciHubURLs(
    item: Zotero.Item,
    templates: string[],
  ): Promise<URL[]> {
    const urls: URL[] = [];
    for (const doi of await Utils.extractDOIs(item)) {
      const encoded = encodeURI(doi).replace(/[?#]/g, encodeURIComponent);
      for (const template of templates) {
        urls.push(new URL(template.replace("{doi}", () => encoded)));
      }
    }
    return urls;
  }

  private static get urlTemplates(): string[] {
    return CustomResolverManager.shared.customResolvers
      .map((r) => r.url)
      .filter(isValidResolverURL);
  }

  private static getRawPDFUrl(
    doc: Document | null | undefined,
    selectors: readonly string[],
  ): string | null {
    if (!doc) return null;
    for (const selector of selectors) {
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

  // Returns whether the PDF was attached (false: cancelled on the way).
  private static async fetchPDF(
    scihubUrl: URL,
    item: Zotero.Item,
    state: FetchState,
  ): Promise<boolean> {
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
    if (state.cancelled) return false;
    if (xhr.status === 403) {
      throw Object.assign(
        new BlockedMirrorError("HTTP 403 Forbidden"),
        { status: 403 },
      );
    }
    if (xhr.status !== 200) {
      throw Object.assign(new Error(`HTTP ${xhr.status} ${xhr.statusText}`), {
        status: xhr.status,
      });
    }
    const doc = xhr.responseXML;
    const body = doc?.querySelector("body");
    const html = String(
      (body as HTMLElement | null)?.innerHTML ||
        (doc as unknown as HTMLElement | null)?.innerHTML ||
        "",
    );
    let rawPDFUrl = this.getRawPDFUrl(doc, this.pdfSelectors);
    if (!rawPDFUrl) {
      // Tested before the generic iframe: a verification page has iframes too.
      if (this.blockedPageRegexes.some((regex) => regex.test(html))) {
        throw new BlockedMirrorError(getString("popwin-verification"));
      }
      rawPDFUrl = this.getRawPDFUrl(doc, ["iframe[src]"]);
    }
    if (!rawPDFUrl) {
      if (this.pdfNotAvailable(body)) {
        throw new PDFNotFoundError(`PDF is not available: ${scihubUrl}`);
      }
      throw new Error(getString("popwin-nopdflink"));
    }

    // Relative links refer to the page reached after redirects.
    const pdfUrl = new URL(rawPDFUrl, xhr.responseURL || scihubUrl.href);
    if (scihubUrl.protocol === "https:") pdfUrl.protocol = "https:";
    try {
      return await Utils.attachRemotePDF(pdfUrl, item, state);
    } catch (error) {
      if (error instanceof AttachmentSaveError) throw error;
      // Without the status: it is the file server's, not this mirror's.
      throw new Error(
        `${pdfUrl.host}: ${(error as Error | null)?.message || String(error)}`,
      );
    }
  }

  private static pdfNotAvailable(body?: Element | null): boolean {
    // No parsable page at all says nothing about the PDF.
    if (!body) return false;
    const innerHTML = (body as HTMLElement)?.innerHTML as string | undefined;
    if (!innerHTML || innerHTML.trim() === "") {
      return true;
    }
    return this.pdfNotAvailableRegexes.some((regex) => regex.test(innerHTML));
  }
}
