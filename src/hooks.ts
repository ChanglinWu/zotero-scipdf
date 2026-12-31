import { getString, initLocale } from "./utils/locale";
import { registerPrefsScripts } from "./modules/preferenceScript";
import { getPref, setPref } from "./utils/prefs";
import { sciHubCustomResolver, presetSciHubCustomResolvers } from "./modules/CustomResolver";
import { CustomResolverManager } from "./modules/CustomResolverManager";
import { Common } from "./modules/Common";
import { BrowserAssist } from "./modules/BrowserAssist";
import { SciHubFetcher } from "./modules/SciHubFetcher";

async function onStartup() {
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);

  initLocale();


  if (!getPref("firstInstall")) {
    setPref("firstInstall", true);
    const url = Zotero.Prefs.get("zoteroscihub.scihub_url");
    let autoDownload = false;
    if (Zotero.Prefs.get("zoteroscihub.automatic_pdf_download")) {
      autoDownload = true;
    }
    // Zotero's own lookups use the sites only after the user turns that on.
    setPref("useInZotero", autoDownload);
    if (url && typeof url === 'string') {
      const resolver = sciHubCustomResolver(url, autoDownload);
      CustomResolverManager.shared.appendCustomResolversInZotero([resolver]);
    } else {
      CustomResolverManager.shared.appendCustomResolversInZotero(presetSciHubCustomResolvers(false));
    }
  } else {
    // Restore saved choices without re-adding defaults or enabling downloads.
    CustomResolverManager.shared.appendCustomResolversInZotero(
      CustomResolverManager.shared.customResolvers,
    );
  }

  // Upgrade resolvers stored by 8.1.x (selector "#pdf" no longer matches).
  CustomResolverManager.shared.migrateLegacyResolvers();

  await Common.registerPrefs();

  await Promise.all(
    Zotero.getMainWindows().map((win) => onMainWindowLoad(win)),
  );

  // Mark initialized as true to confirm plugin loading status
  // outside of the plugin (e.g. scaffold testing process)
  addon.data.initialized = true;
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow): Promise<void> {
  Common.registerRightClickMenuItem(win);
}

async function onMainWindowUnload(win: Window): Promise<void> {
  Common.removeMenuItem(win);
}

// removeResolvers: the plugin is being disabled or uninstalled, not updated.
function onShutdown(removeResolvers = false): void {
  SciHubFetcher.cancelAll();
  BrowserAssist.cancel();
  if (removeResolvers) CustomResolverManager.shared.detachFromZotero();
  Common.unregisterMenus();
  // Remove addon object
  addon.data.alive = false;
  // @ts-expect-error - Plugin instance is not typed
  delete Zotero[addon.data.config.addonInstance];
}


/**
 * This function is just an example of dispatcher for Preference UI events.
 * Any operations should be placed in a function to keep this funcion clear.
 * @param type event type
 * @param data event data
 */
async function onPrefsEvent(type: string, data: { [key: string]: any }) {
  switch (type) {
    case "load":
      registerPrefsScripts(data.window);
      break;
    default:
      return;
  }
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onPrefsEvent,
};
