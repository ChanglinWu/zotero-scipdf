import { BLOCKED_PAGE } from "./blockedPage";

const PDF_PATH = /\.pdf(?:$|[?#])|\/(?:e?pdf|pdfft|article-pdf|pdfdirect)(?:\/|$|[?#])/i;
const NOT_THE_PAPER =
  /suppl|supporting|appendix|esm\d|mmc\d|_si_|checklist|copyright|license|guide|brochure/i;

function resolve(value: string | null | undefined, base: string): URL | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim(), base);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

/** The links behind the "PDF" button of an article page, most reliable first. */
export function findPDFLinks(doc: Document, pageURL: string): URL[] {
  const found = new Map<string, URL>();
  const add = (value: string | null | undefined) => {
    const url = resolve(value, pageURL);
    if (url && url.href !== pageURL && !found.has(url.href)) {
      found.set(url.href, url);
    }
  };
  // The tag publishers set for Google Scholar.
  for (const meta of doc.querySelectorAll('meta[name="citation_pdf_url" i]')) {
    add(meta.getAttribute("content"));
  }
  for (const link of doc.querySelectorAll('link[type="application/pdf"]')) {
    add(link.getAttribute("href"));
  }
  const byText: string[] = [];
  const byPath: string[] = [];
  for (const anchor of doc.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href") || "";
    const text = [
      anchor.textContent,
      anchor.getAttribute("title"),
      anchor.getAttribute("aria-label"),
    ]
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (NOT_THE_PAPER.test(href) || NOT_THE_PAPER.test(text)) continue;
    // Links in the reference list lead to other papers.
    if (anchor.closest('[class*="reference" i], [id*="reference" i], [class*="related" i], [class*="recommend" i]')) {
      continue;
    }
    if (text.length <= 60 && /\bPDF\b/i.test(text)) byText.push(href);
    else if (PDF_PATH.test(href)) byPath.push(href);
  }
  [...byText, ...byPath].forEach(add);
  return [...found.values()].slice(0, 3);
}

/** The PDF shown inside the page that the button opens. */
export function findEmbeddedPDF(doc: Document, pageURL: string): URL | null {
  for (const [selector, attribute] of [
    ['embed[type="application/pdf"]', "src"],
    ['object[type="application/pdf"]', "data"],
    ["iframe[src]", "src"],
    ["embed[src]", "src"],
    ["object[data]", "data"],
  ]) {
    for (const element of doc.querySelectorAll(selector)) {
      let url = resolve(element.getAttribute(attribute), pageURL);
      // A viewer page such as viewer.html?file=/paper.pdf
      const file = url?.searchParams.get("file");
      if (url && file) url = resolve(file, url.href);
      if (
        url &&
        (selector.includes("application/pdf") || PDF_PATH.test(url.href))
      ) {
        return url;
      }
    }
  }
  return findPDFLinks(doc, pageURL)[0] ?? null;
}

export function isBlockedPage(status: number, doc?: Document | null): boolean {
  if (status === 401 || status === 403) return true;
  const html = String(doc?.documentElement?.innerHTML || "");
  // Article pages can mention a captcha somewhere in their scripts.
  return (
    !doc?.querySelector('meta[name^="citation_" i]') &&
    BLOCKED_PAGE.some((regex) => regex.test(html))
  );
}
