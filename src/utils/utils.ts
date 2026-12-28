import { matchDOIs } from "./identifierPatterns";

// The PDF was downloaded but could not be saved: another mirror will not help.
export class AttachmentSaveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentSaveError";
    Object.setPrototypeOf(this, AttachmentSaveError.prototype);
  }
}

export class Utils {
  // Only identifiers that name this item itself. DOIs in the title, in free text
  // of Extra or in attachments may belong to other papers.
  static async extractDOIs(item: Zotero.Item): Promise<string[]> {
    const field = (name: "DOI" | "extra" | "url") =>
      String(item.getField(name) || "");
    const extraDOI = /^\s*DOI\s*:\s*(.+)$/im.exec(field("extra"))?.[1] ?? "";
    for (const text of [field("DOI"), extraDOI, field("url")]) {
      const matches = matchDOIs(text);
      if (matches.length) return matches.slice(0, 1);
    }
    return [];
  }

  // Returns whether the PDF was attached (false: cancelled during the download).
  static async attachRemotePDF(
    pdfURL: URL,
    item: Zotero.Item,
    state: { cancelled: boolean },
  ): Promise<boolean> {
    const title = item.getField("title") as string;
    // zotero-types still has the old signature (item, formatString).
    const baseName = Zotero.Attachments.getFileBaseNameFromItem(item, {
      attachmentTitle: title,
    } as unknown as string);
    const filename = `${baseName || "document"}.pdf`;
    const directory = await Zotero.Attachments.createTemporaryStorageDirectory();
    try {
      const file = directory.clone();
      file.append(filename);
      // importFromURL() would keep retrying a failing server for up to an hour.
      await Zotero.Attachments.downloadFile(pdfURL.href, file.path, {
        enforceFileType: true,
        shouldDisplayCaptcha: true,
        errorDelayMax: 0,
        noRetryOnThrottle: true,
      } as Parameters<typeof Zotero.Attachments.downloadFile>[2]);
      if (state.cancelled) return false;
      try {
        await Zotero.Attachments.createURLAttachmentFromTemporaryStorageDirectory(
          {
            directory: directory.path,
            libraryID: item.libraryID,
            parentItemID: item.id,
            title,
            filename,
            url: pdfURL.href,
            contentType: "application/pdf",
          },
        );
        return true;
      } catch (error) {
        throw new AttachmentSaveError(
          (error as Error | null)?.message || String(error),
        );
      }
    } finally {
      // Gone already when the attachment was created: Zotero moves the folder.
      if (directory.exists()) directory.remove(true);
    }
  }

  static showPopWin(
    title: string,
    message: string,
    type?: "fail" | "success" | "default",
    closeTime: number = 3000,
  ) {
    const win = new ztoolkit.ProgressWindow(title, {
      closeOnClick: true,
      closeTime: closeTime,
    }).createLine({
      text: message,
      type: type,
      progress: 0,
    });
    win.show(closeTime);
    return win;
  }
}
