import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { isValidResolverURL, sciHubCustomResolver } from "./CustomResolver";
import { CustomResolverManager } from "./CustomResolverManager";

export async function registerPrefsScripts(_window: Window) {
  // This function is called when the prefs window is opened
  // See addon/content/preferences.xhtml onpaneload
  if (!addon.data.prefs) {
    addon.data.prefs = {
      window: _window,
    };
  } else {
    addon.data.prefs.window = _window;
  }
  const autoDownloadCheckbox = _window.document.querySelector(`#zotero-prefpane-${config.addonRef}-autoDownload`) as XUL.Checkbox;
  const urlInput = _window.document.querySelector(`#zotero-prefpane-${config.addonRef}-scihubUrl`) as HTMLInputElement;

  const resolver = CustomResolverManager.shared.customResolvers;
  autoDownloadCheckbox.checked = resolver.length > 0 && resolver[0].automatic !== false;
  urlInput.value = resolver.map((e) => e.url).join(';');

  const updateResolver = () => {
    const urls = urlInput.value.split(/[;,，；、\s]+/).filter(Boolean);
    CustomResolverManager.shared.removeAllCustomResolversInZotero();
    const setedURLs: string[] = [];
    for (const url of new Set(urls)) {
      const resolver = sciHubCustomResolver(url, autoDownloadCheckbox.checked);
      if (isValidResolverURL(resolver.url)) {
        CustomResolverManager.shared.appendCustomResolversInZotero([resolver]);
        setedURLs.push(resolver.url);
      } else {
        new ztoolkit.ProgressWindow(config.addonName, {
          closeOnClick: true,
          closeTime: 3000,
        }).createLine({
          text: getString("popwin-invalidurl", { args: { url } }),
          type: 'fail',
          progress: 0
        }).show();
      }
    }
    urlInput.value = setedURLs.join(',');
  }
  autoDownloadCheckbox.addEventListener("command", () => {
    updateResolver();
  });

  urlInput.addEventListener("change", () => {
    updateResolver();
  });
}
