import { getPref, setPref } from "../utils/prefs";

const DAY = 24 * 60 * 60 * 1000;
/** How long a publisher is taken straight to the browser. */
export const ASKS_FOR = 30 * DAY;
/**
 * How long all papers of a publisher are opened at once after a PDF arrived.
 * The browser keeps the verification itself; the publisher decides how long it
 * is valid, so this is only a guess that saves waiting.
 */
export const VERIFIED_FOR = 30 * 60 * 1000;

interface PublisherRecord {
  asks?: number;
  verified?: number;
}

/**
 * Remembers which publishers ask for human verification and when a PDF from
 * them last arrived. Dates only: no cookies and nothing about the papers.
 */
export class PublisherRecords {
  /** The DOI prefix, or the host of the article page. */
  static keyOf(doi: string | undefined, url: string): string {
    if (doi) return doi.split("/")[0];
    try {
      return new URL(url).host;
    } catch {
      return "";
    }
  }

  static asksForVerification(key: string) {
    return this.recent(this.all()[key]?.asks, ASKS_FOR);
  }

  static recentlyVerified(key: string) {
    return this.recent(this.all()[key]?.verified, VERIFIED_FOR);
  }

  static mark(key: string, what: "asks" | "verified") {
    if (!key) return;
    const records = this.all();
    records[key] = { ...records[key], [what]: Date.now() };
    for (const [other, { asks, verified }] of Object.entries(records)) {
      if (!this.recent(Math.max(asks ?? 0, verified ?? 0), ASKS_FOR)) {
        delete records[other];
      }
    }
    setPref("publishers", JSON.stringify(records));
  }

  static clear() {
    setPref("publishers", "{}");
  }

  static list(): string[] {
    const records = this.all();
    return Object.keys(records)
      .filter((key) => this.recent(records[key].asks, ASKS_FOR))
      .sort();
  }

  private static recent(time: number | undefined, span: number) {
    const age = Date.now() - (time ?? 0);
    return age >= 0 && age < span;
  }

  private static all(): Record<string, PublisherRecord> {
    try {
      const value = JSON.parse(getPref("publishers") || "{}");
      return value && typeof value === "object" && !Array.isArray(value)
        ? value
        : {};
    } catch {
      return {};
    }
  }
}
