import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { BrowserAssist } from "./BrowserAssist";
import { SciHubFetcher } from "./SciHubFetcher";

export class Common {
  private static readonly itemMenuID = "scipdf-itemmenu-scihub-fetch";
  private static readonly legacyCleanups = new Map<Window, () => void>();
  private static readonly commands: {
    label: "menuitem-fetch" | "menuitem-browser";
    run: (items: Zotero.Item[]) => Promise<void>;
  }[] = [
    { label: "menuitem-fetch", run: (items) => SciHubFetcher.updateItems(items) },
    { label: "menuitem-browser", run: (items) => BrowserAssist.start(items) },
  ];

  static async registerPrefs() {
    const prefOptions = {
      pluginID: config.addonID,
      src: rootURI + "content/preferences.xhtml",
      scripts: [rootURI + "content/preferences.js"],
      label: getString("prefs-title"),
      image: `chrome://${config.addonRef}/content/icons/sci-hub-logo.svg`,
      defaultXUL: true,
    };
    await Zotero.PreferencePanes.register(prefOptions);
  }

  static registerRightClickMenuItem(win: _ZoteroTypes.MainWindow) {
    const menuIcon = `chrome://${config.addonRef}/content/icons/sci-hub-logo.svg`;
    if (Zotero.MenuManager) {
      // registerMenu() returns a namespaced ID, so compare by count.
      if (addon.data.registeredMenuIDs.length) {
        return;
      }
      const registeredMenuID = Zotero.MenuManager.registerMenu({
        menuID: this.itemMenuID,
        pluginID: config.addonID,
        target: "main/library/item",
        menus: this.commands.map(({ label, run }) => ({
          menuType: "menuitem" as const,
          icon: menuIcon,
          onShowing: (_event: Event, context: any) => {
            context.menuElem.setAttribute("label", getString(label));
            context.setIcon(menuIcon);
            const items =
              context.items ?? Zotero.getActiveZoteroPane().getSelectedItems();
            context.setVisible(
              items.some((item: Zotero.Item) => item.isRegularItem()),
            );
          },
          onCommand: (_event: Event, context: any) => {
            const items =
              context.items ?? Zotero.getActiveZoteroPane().getSelectedItems();
            run(items).catch((e) => Zotero.logError(e));
          },
        })),
      });
      if (registeredMenuID) {
        addon.data.registeredMenuIDs.push(registeredMenuID);
      }
      return;
    }

    // Zotero 7 has no MenuManager.
    const doc = win.document;
    const menu = doc.getElementById("zotero-itemmenu");
    if (!menu || this.legacyCleanups.has(win)) return;
    const menuitems = this.commands.map(({ label, run }) => {
      const menuitem = doc.createXULElement("menuitem") as XUL.MenuItem;
      menuitem.setAttribute("class", "menuitem-iconic");
      menuitem.setAttribute("label", getString(label));
      menuitem.setAttribute("image", menuIcon);
      menuitem.addEventListener("command", () => {
        run(win.ZoteroPane.getSelectedItems()).catch((e) => Zotero.logError(e));
      });
      menu.appendChild(menuitem);
      return menuitem;
    });
    const onShowing = (event: Event) => {
      if (event.target !== menu) return;
      const visible = win.ZoteroPane.getSelectedItems().some((item) =>
        item.isRegularItem(),
      );
      for (const menuitem of menuitems) menuitem.hidden = !visible;
    };
    menu.addEventListener("popupshowing", onShowing);
    this.legacyCleanups.set(win, () => {
      menu.removeEventListener("popupshowing", onShowing);
      for (const menuitem of menuitems) menuitem.remove();
    });
  }

  static removeMenuItem(win: Window) {
    this.legacyCleanups.get(win)?.();
    this.legacyCleanups.delete(win);
  }

  static unregisterMenus() {
    for (const menuID of addon.data.registeredMenuIDs) {
      Zotero.MenuManager?.unregisterMenu(menuID);
    }
    addon.data.registeredMenuIDs = [];
    for (const win of Zotero.getMainWindows()) this.removeMenuItem(win);
  }
}
