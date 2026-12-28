# SciPDF For Zotero

[![zotero target version](https://img.shields.io/badge/Zotero-7+-green?style=flat-square&logo=zotero&logoColor=CC2936)](https://www.zotero.org)
[![Using Zotero Plugin Template](https://img.shields.io/badge/Using-Zotero%20Plugin%20Template-blue?style=flat-square&logo=github)](https://github.com/windingwind/zotero-plugin-template)

English | [简体中文](doc/README-zhCN.md)


# Introduction
This is a Sci-Hub plugin designed for Zotero 7 and Zotero 8.  
This plugin utilizes Zotero's built-in [PDF resolvers](https://www.zotero.org/support/kb/custom_pdf_resolvers) feature.  
It automatically writes Sci-Hub's resolver into the `extensions.zotero.findPDFs.resolvers` field and enabling automatic PDF downloads from Sci-Hub within Zotero.

> [Detail code in Zotero](https://github.com/zotero/zotero/blob/5536f8d2bd08ddac9074b9df05b7d205273835e7/chrome/content/zotero/xpcom/attachments.js#L1350)  
> [Custom PDF resolvers](https://www.zotero.org/support/kb/custom_pdf_resolvers)  
> [Zotero Chinese user guide](https://zotero-chinese.com/user-guide/plugins/Zotero-scihub.html#操作步骤)  

# Usage
Download and install the [latest release xpi file](https://github.com/ChanglinWu/zotero-scipdf/releases/latest).

- For items missing attachments prior to the installation of the plugin, right-click on the item and click on `Find Full Text`.
- For newly added items with a `DOI`, if the `Automatically download PDFs` option is enabled in the preferences, Zotero will attempt to download the attachments automatically.

### Add/Remove Sci-Hub Sites
Upon first installation, the plugin will come pre-configured with some common Sci-Hub sites. If you need to add other Sci-Hub sites or remove existing ones, you can edit them in the plugin's settings. Different sites can be separated by commas `,`.

# FAQs
- Items missing a `DOI` do not have the "Find Full Text" option and cannot be downloaded via Sci-Hub.
- Items that already have associated attachments do not have the `Find Full Text` option.

## Modified version

This is a modified copy of [syt2/zotero-scipdf](https://github.com/syt2/zotero-scipdf) (AGPL-3.0), changed in December 2026. It is not maintained by the original author.

- Security: `zotero-plugin-toolkit` is no longer bundled. It tries to register `zotero://plugin`, which installs a plugin from any URL without asking, and `zotero://ztoolkit-debug`, which runs code from a link after a prompt or password check. Zotero 10.0.11 blocks both itself; earlier versions may not. There are no runtime dependencies now.
- Updates no longer come from the original repository.
- Automatic download is off on first installation, and the choice survives upgrades.
- Disabling or uninstalling removes the plugin's resolvers from Zotero.
- Only the item's own DOI is used; items that already have a PDF are skipped.
- A failing file server no longer blocks the queue.

Build: `npm ci --ignore-scripts`, then the two steps in `build-xpi.py`. Tests: `npm run test:unit`.

Many papers on Sci-Hub are there without the publisher's permission. Check your local law and your institution's rules; prefer open-access copies and library access.
