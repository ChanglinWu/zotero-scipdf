import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { PublisherRecords } from "./PublisherRecords";
import { getPref, setPref } from "../utils/prefs";
import { Popup } from "../utils/popup";
import { Utils } from "../utils/utils";

const MAX_ITEMS = 10;
const TIMEOUT = 15 * 60 * 1000;

interface Wanted {
  item: Zotero.Item;
  doi?: string;
  publisher: string;
}

/**
 * For publishers that ask for human verification: opens the PDF in the user's
 * own browser and attaches it once the user has saved it.
 * Of each publisher one paper is opened first; the others follow when its PDF
 * has arrived, so the user passes the verification once.
 */
export class BrowserAssist {
  private static readonly waiting = new Map<number, Wanted>();
  // Held back until the first PDF of the same publisher has arrived.
  private static readonly held = new Map<string, Wanted[]>();
  private static opening: Promise<void> = Promise.resolve();
  private static running = false;
  private static cancelled = false;

  static cancel() {
    this.cancelled = true;
    this.waiting.clear();
    this.held.clear();
  }

  static async start(items: Zotero.Item[]) {
    const wanted: Wanted[] = [];
    for (const item of items) {
      if (!item.isRegularItem() || this.waiting.has(item.id)) continue;
      const library = Zotero.Libraries.get(item.libraryID);
      if (!library || !library.editable || !library.filesEditable) continue;
      if (await Utils.hasFullText(item)) continue;
      const doi = (await Utils.extractDOIs(item))[0];
      const url = item.getField("url") as string;
      const publisher = PublisherRecords.keyOf(doi, url);
      if (publisher) wanted.push({ item, doi, publisher });
    }
    if (!wanted.length) {
      Utils.showPopWin(config.addonName, getString("popwin-browsernone"));
      return;
    }
    const chosen = wanted.slice(0, MAX_ITEMS);
    const folder = await this.confirmFolder(chosen.length, wanted.length);
    if (!folder) return;

    let known: Set<string>;
    try {
      known = new Set(await IOUtils.getChildren(folder));
    } catch (error) {
      Zotero.logError(error as Error);
      Utils.showPopWin(
        config.addonName,
        getString("popwin-browserfolder", { args: { folder } }),
        "fail",
        0,
      );
      return;
    }
    this.cancelled = false;
    const now: Wanted[] = [];
    for (const entry of chosen) {
      const { publisher } = entry;
      const first = ![...this.waiting.values()].some(
        (other) => other.publisher === publisher,
      );
      this.waiting.set(entry.item.id, entry);
      if (first || PublisherRecords.recentlyVerified(publisher)) {
        now.push(entry);
      } else {
        this.held.set(publisher, [...(this.held.get(publisher) ?? []), entry]);
      }
    }
    const watching = this.running ? null : this.watch(folder, known);
    this.open(now);
    await watching;
  }

  // One after another, a few seconds apart.
  private static open(entries: Wanted[]) {
    this.opening = this.opening.then(async () => {
      for (const { item, doi } of entries) {
        if (!this.waiting.has(item.id)) continue;
        try {
          this.launch(await this.pageToOpen(item, doi));
        } catch (error) {
          Zotero.logError(error as Error);
        }
        await Zotero.Promise.delay(3000);
      }
    });
  }

  private static launch(url: string) {
    if (!/^https?:\/\//i.test(url)) return;
    const browser = getPref("assistBrowser")?.trim();
    if (!browser || !Zotero.isMac) {
      Zotero.launchURL(url);
      return;
    }
    (Zotero.Utilities.Internal as any)
      .exec("/usr/bin/open", ["-a", browser, url])
      .then((result: unknown) => {
        if (result !== true) throw result;
      })
      .catch((error: Error) => {
        Zotero.logError(error);
        Utils.showPopWin(
          config.addonName,
          getString("popwin-browsernotfound", { args: { browser } }),
          "fail",
          8000,
        );
        Zotero.launchURL(url);
      });
  }

  /** The PDF itself if Zotero's open-access service knows it, else the article. */
  static async pageToOpen(item: Zotero.Item, doi?: string): Promise<string> {
    if (!doi) return item.getField("url") as string;
    try {
      const found: { url?: string; version?: string }[] = await (
        Zotero.Utilities.Internal as any
      ).getOpenAccessPDFURLs(doi);
      const usable = found.filter((o) => /^https?:\/\//i.test(o.url || ""));
      const best =
        usable.find((o) => /^published/i.test(o.version || "")) ?? usable[0];
      if (best) return best.url!;
    } catch (error) {
      Zotero.logError(error as Error);
    }
    return `https://doi.org/${encodeURI(doi).replace(/[?#]/g, encodeURIComponent)}`;
  }

  private static async confirmFolder(
    count: number,
    total: number,
  ): Promise<string | null> {
    let folder =
      getPref("watchFolder") ||
      Services.dirsvc.get("DfltDwnld", Components.interfaces.nsIFile).path;
    if (getPref("assistConfirmed") && total <= 5) return folder;
    const prompt = Services.prompt;
    const win = Zotero.getMainWindow();
    for (;;) {
      const remember = { value: !!getPref("assistConfirmed") };
      const button = prompt.confirmEx(
        win as any,
        getString("browser-title"),
        getString("browser-text", { args: { count, total, folder } }),
        prompt.BUTTON_POS_0! * prompt.BUTTON_TITLE_IS_STRING! +
          prompt.BUTTON_POS_1! * prompt.BUTTON_TITLE_CANCEL! +
          prompt.BUTTON_POS_2! * prompt.BUTTON_TITLE_IS_STRING!,
        getString("browser-start"),
        "",
        getString("browser-folder"),
        getString("browser-remember"),
        remember,
      );
      if (button === 1) return null;
      if (button === 0) {
        setPref("assistConfirmed", remember.value);
        return folder;
      }
      const { FilePicker } = ChromeUtils.importESModule(
        "chrome://zotero/content/modules/filePicker.mjs",
      );
      const picker = new FilePicker();
      picker.init(win, getString("browser-folder"), picker.modeGetFolder);
      if ((await picker.show()) === picker.returnOK) {
        folder = picker.file as string;
        setPref("watchFolder", folder);
      }
    }
  }

  private static async watch(folder: string, known: Set<string>) {
    this.running = true;
    const popup = new Popup(
      getString("browser-title"),
      this.waitingText(),
      "default",
      0,
    );
    popup.addDescription(getString("popwin-browserhint"));
    const close = popup.win.close.bind(popup.win);
    popup.win.close = () => {
      this.cancel();
      close();
    };
    const sizes = new Map<string, number>();
    let deadline = Date.now() + TIMEOUT;
    let left = this.waiting.size;
    try {
      while (this.waiting.size && !this.cancelled && Date.now() < deadline) {
        await Zotero.Promise.delay(2000);
        if (this.waiting.size > left) deadline = Date.now() + TIMEOUT;
        for (const path of await IOUtils.getChildren(folder)) {
          if (known.has(path) || !/\.pdf$/i.test(path)) continue;
          const { size } = await IOUtils.stat(path);
          // Still being written: wait until the size stays the same.
          if (!size || sizes.get(path) !== size) {
            sizes.set(path, size ?? 0);
            continue;
          }
          known.add(path);
          await this.addFile(path);
          if (this.cancelled) break;
        }
        if (this.waiting.size !== left) {
          left = this.waiting.size;
          popup.changeLine({ text: this.waitingText(), progress: 0 });
        }
      }
    } catch (error) {
      Zotero.logError(error as Error);
    } finally {
      this.running = false;
      this.waiting.clear();
      this.held.clear();
      popup.win.close = close;
      close();
    }
  }

  private static waitingText() {
    let held = 0;
    for (const entries of this.held.values()) held += entries.length;
    return getString(held ? "popwin-browserheld" : "popwin-browserwaiting", {
      args: { count: this.waiting.size, held },
    });
  }

  /** Attaches a copy if the text shows which waiting item the PDF belongs to. */
  private static async addFile(path: string) {
    const name = PathUtils.filename(path);
    const text = await Utils.textOfFile(path);
    const matches: Wanted[] = [];
    for (const entry of this.waiting.values()) {
      const { item, doi } = entry;
      const title = item.getField("title") as string;
      if (Utils.textMatchesItem(text, title, doi) === true) matches.push(entry);
    }
    if (this.cancelled) return;
    if (matches.length !== 1) {
      Utils.showPopWin(
        getString("popwin-browserunmatched"),
        getString("popwin-browserunmatchedtext", { args: { name } }),
        "fail",
        0,
      );
      return;
    }
    const [{ item, publisher }] = matches;
    this.waiting.delete(item.id);
    // It got through: the browser is verified, open the others.
    PublisherRecords.mark(publisher, "verified");
    this.open(this.held.get(publisher) ?? []);
    this.held.delete(publisher);
    try {
      if (await Utils.hasFullText(item)) return;
      const title = Zotero.getString("attachment.fullText");
      await Zotero.Attachments.importFromFile({
        file: path,
        libraryID: item.libraryID,
        parentItemID: item.id,
        title,
        fileBaseName: Utils.fileBaseName(item, title),
        contentType: "application/pdf",
      } as Parameters<typeof Zotero.Attachments.importFromFile>[0]);
      Utils.showPopWin(
        getString("popwin-fetchsuccess"),
        item.getDisplayTitle(),
        "success",
        5000,
      );
    } catch (error) {
      Zotero.logError(error as Error);
      Utils.showPopWin(
        getString("popwin-fetchfailed"),
        `${item.getDisplayTitle()}\n${(error as Error | null)?.message || error}`,
        "fail",
        0,
      );
    }
  }
}
