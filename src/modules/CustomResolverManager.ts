import { LargePrefHelper } from "zotero-plugin-toolkit";
import { config } from "../../package.json";
import {
  CustomResolver,
  PDF_SELECTOR,
  isCustomResolverEqual,
  sciHubCustomResolver,
} from "./CustomResolver";

export class CustomResolverManager {
  private static _shared?: CustomResolverManager;
  private static zoteroCustomResolversPrefKey: Readonly<string> = 'extensions.zotero.findPDFs.resolvers';
  private static customResolversPrefKey: Readonly<string> = 'resolvers';
  private static customResolversLargerPrefKey: Readonly<string> = 'userCustomResolvers';
  static get shared() {
    if (!this._shared) { this._shared = new CustomResolverManager(); }
    return this._shared;
  }

  // user custom resolvers
  private prefs = new LargePrefHelper(CustomResolverManager.customResolversLargerPrefKey, config.prefsPrefix, 'parser');
  get customResolvers() {
    return this.prefs.getValue(CustomResolverManager.customResolversPrefKey) as CustomResolver[] ?? [];
  }
  private set customResolvers(value: CustomResolver[]) {
    this.prefs.setValue(CustomResolverManager.customResolversPrefKey, value);
  }

  // system custom resolvers
  appendCustomResolversInZotero(resolvers: CustomResolver[] | Readonly<CustomResolver[]>) {
    this.customResolversInZotero = this.customResolversInZotero.concat(resolvers.filter(value => this.customResolversInZotero.findIndex(e => isCustomResolverEqual(e, value)) < 0))
    this.customResolvers = this.customResolvers.concat(resolvers.filter(value => this.customResolvers.findIndex(e => isCustomResolverEqual(e, value)) < 0))
  }
  removeCustomResolversInZotero(resolvers: CustomResolver[]) {
    this.customResolversInZotero = this.customResolversInZotero.filter(value => !resolvers.find(e => isCustomResolverEqual(e, value)));
    this.customResolvers = this.customResolvers.filter(value => !resolvers.find(e => isCustomResolverEqual(e, value)));
  }
  removeAllCustomResolversInZotero() {
    this.removeCustomResolversInZotero(this.customResolvers);
  }
  // Take the plugin's entries out of Zotero but remember them, for disabling and
  // uninstalling: Zotero would go on using them without the plugin.
  detachFromZotero() {
    const own = this.customResolvers;
    this.customResolversInZotero = this.customResolversInZotero.filter(value => !own.some(e => isCustomResolverEqual(e, value)));
  }
  private get customResolversInZotero() {
    const values = Zotero.Prefs.get(CustomResolverManager.zoteroCustomResolversPrefKey, true);
    if (typeof values !== 'string') { return []; }
    if (!values.trim()) { return []; }
    try {
      const result = JSON.parse(values);
      return (Array.isArray(result) ? result : [result]).filter(r => r && typeof r === 'object') as CustomResolver[];
    } catch (e) {
      // Same as Zotero, which ignores a value it cannot parse.
      Zotero.debug(`[Sci-PDF] ignoring malformed ${CustomResolverManager.zoteroCustomResolversPrefKey}: ${values}`);
      Zotero.logError(e as Error);
      return [];
    }
  }
  private set customResolversInZotero(resolvers: CustomResolver[]) {
    Zotero.Prefs.set(CustomResolverManager.zoteroCustomResolversPrefKey, JSON.stringify(resolvers), true);
  }


  // Upgrade resolvers saved by older versions (selector "#pdf" no longer
  // matches current Sci-Hub / Sci-Net pages). Runs once per installation.
  migrateLegacyResolvers() {
    const versionKey = `${config.prefsPrefix}.resolverSchemaVersion`;
    if (Number(Zotero.Prefs.get(versionKey, true) || 0) >= 2) return;
    try {
      // Only this plugin's own entries; others in the shared preference stay as they are.
      const old = this.customResolvers;
      if (old.length) {
        const upgraded: CustomResolver[] = [];
        for (const r of old) {
          const updated: CustomResolver = r.mode === 'html' && (!r.selector || r.selector === '#pdf')
            ? { ...r, selector: PDF_SELECTOR, attribute: 'src' }
            : r;
          if (!upgraded.some(e => isCustomResolverEqual(e, updated))) upgraded.push(updated);
        }
        if (!upgraded.some(r => r.url.startsWith('https://sci-net.xyz/'))) {
          // Automatic only if the user has automatic download on.
          const automatic = old.some(r => r.automatic !== false);
          upgraded.unshift(sciHubCustomResolver('https://sci-net.xyz/{doi}', automatic));
        }
        this.removeCustomResolversInZotero(old);
        this.appendCustomResolversInZotero(upgraded);
      }

      Zotero.Prefs.set(versionKey, 2, true);
      Zotero.debug('[Sci-PDF] migrated legacy resolvers to selector ' + PDF_SELECTOR);
    } catch (e) {
      Zotero.logError(e as Error);
    }
  }
}
