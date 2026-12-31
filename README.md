# Sci-PDF for Zotero 10 (modified version)

English | [简体中文](doc/README-zhCN.md)

A modified copy of [syt2/zotero-scipdf](https://github.com/syt2/zotero-scipdf) (AGPL-3.0-or-later), improved for and tested on **Zotero 10** (10.0.11), December 2026. It is not maintained by the original author. The manifest also allows Zotero 7 to 9 and 11, but this version has not been tested there.

**Security:** the two entry points of the former toolkit library that could install plugins or run code from an outside link have been removed. A review of the source, the dependencies and the build found no backdoor. The plugin still contacts the sites in its settings and uses Zotero's own interfaces; see [Privacy](#privacy).

## What it does

| Menu entry | From | Where it looks | Shown for |
| --- | --- | --- | --- |
| Find Full Text | Zotero | DOI page, item URL, open access, then custom sites (if turned on in the settings) | items with a DOI, URL or PMCID and no PDF or EPUB |
| Fetch PDF | this plugin | open access through Zotero (optionally the publisher page first), then the PDF button of the article page, then the sites in the settings | every regular item; items with a PDF or EPUB are skipped |
| Open PDF in Browser and Attach | this plugin | opens the PDF in your own browser and attaches it after you have saved it | every regular item; items with a PDF or EPUB are skipped |

The sites need a DOI: in the DOI field, on a `DOI:` line in Extra, or in the item's URL.

Many papers on Sci-Hub are there without the publisher's permission. Check your local law and your institution's rules; prefer open-access copies and library access.

## Installation

Download the XPI from the [releases](https://github.com/ChanglinWu/zotero-scipdf/releases/latest), then in Zotero: Tools > Plugins > gear > Install Plugin From File. Restart Zotero once. New versions have to be installed by hand.

## Settings

- **Try the publisher page first**: useful on a campus network or VPN. Off by default. Zotero may show a publisher's verification window.
- **Let Zotero use the sites**: off on first installation, unchanged when upgrading. When it is off, only Fetch PDF uses the sites. Zotero 10.0.11 ignores the "automatic" mark of a site when it saves items, so this is the setting that really switches automatic use off.
- **Sites**: one URL per line. `{doi}` is added at the end if it is missing.

## Publishers that ask for human verification

ACS, ScienceDirect and AIP answered Zotero with a verification page when tested in December 2026, also for open-access papers, so no plugin step inside Zotero can reach their PDF button. The plugin does not try to pass the verification. Instead:

1. Select the items (up to 10 at a time) and choose **Open PDF in Browser and Attach**. The PDF opens directly if Zotero's open-access service knows its address, otherwise the article page.
2. Save each PDF in the browser to the folder shown, normally Downloads.
3. The plugin reads the first two pages of new PDFs in that folder and attaches a copy to the item whose DOI or title matches. Files that match no waiting item are left alone. The saved file stays where it is.

**Verify once:** of each publisher one paper opens first. Pass the verification there and save the PDF; the others then open by themselves. Your browser remembers the verification, and the publisher decides for how long, so it will come back from time to time. The plugin stores no cookies. It only remembers which publishers asked (DOI prefix and date, 30 days) and takes them straight to the browser after Fetch PDF. The list can be cleared in the settings.

**Without saving by hand:** in Chrome (Settings > Privacy and security > Site settings > Additional content settings > PDF documents), Edge or Firefox, set PDFs to be downloaded and not opened. On macOS you can enter the browser to use in the plugin's settings, for example `Google Chrome`. Safari has no such setting.

It waits up to 15 minutes; click the popup to stop. macOS may ask whether Zotero may access the folder.

## Library access

- On campus or VPN: Find Full Text, or Fetch PDF with the publisher option, can reach subscribed papers. A publisher may still refuse.
- With a library login in the browser only: open the article there and save it with the Zotero Connector.
- Library Lookup: set your library's resolver in Zotero's settings under General.

## If nothing is found

- A site that asks for human verification is skipped; the plugin does not try to pass it.
- "Cannot connect": check the network and the [proxy settings](https://www.zotero.org/support/kb/connection_error).
- "May be the wrong paper": the first two pages contain neither the DOI nor most words of the title. The PDF is kept; please check it.
- Other faults: turn on Debug Output Logging in Zotero and look for lines with `[Sci-PDF]`.

## Privacy

- Fetch PDF sends the DOI to Zotero's open-access service, then opens the article page through doi.org and, if that finds nothing, sends the DOI to the sites in the settings, one after another until one answers. Each contacted site sees the DOI and your IP address.
- While Open PDF in Browser and Attach is waiting, the plugin reads new PDFs in the chosen folder on your computer. Nothing is sent anywhere.
- There is no analytics code, no account and no runtime dependency. The settings stay in your Zotero profile.

## Changes from the original

Includes the upstream code up to 8.1.2.

- 8.4.0: verification once per publisher, then the other papers open by themselves; Fetch PDF continues in the browser; choice of browser on macOS. Fixes attaching saved PDFs, which failed in 8.3.0 if Zotero had not read a PDF since it was started.
- 8.3.0: follows the PDF button of article pages, also when the PDF is shown inside the page that opens; Open PDF in Browser and Attach for publishers with human verification.
- 8.2.0: open access first; a real switch for Zotero's own use of the sites; a warning for possible wrong papers; a summary after a batch; at least 1 s between requests to a site, unreachable sites are dropped; larger settings field; short attachment titles as in Zotero; script loading as Zotero 11 asks for; LICENSE and NOTICE in the XPI.
- 8.1.5: `zotero-plugin-toolkit` removed. It tries to register `zotero://plugin`, which installs a plugin from any URL without asking, and `zotero://ztoolkit-debug`, which runs code from a link after a prompt or password check. Zotero 10.0.11 blocks both itself; earlier versions may not.
- 8.1.4: resolvers are removed when the plugin is disabled or uninstalled; only the item's own DOI is used; no duplicate PDFs; settings labels fixed; a failing file server no longer blocks the queue.

## Build

`npm ci --ignore-scripts`, then `python build-xpi.py`. Tests: `npm run test:unit`.
