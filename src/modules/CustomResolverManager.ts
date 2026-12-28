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
  private get customResolversInZotero() {
    const values = Zotero.Prefs.get(CustomResolverManager.zoteroCustomResolversPrefKey, true);
    if (typeof values !== 'string') { return []; }
    let result = JSON.parse(values);
    if (!Array.isArray(result)) {
      result = [result];
    }
    return result as CustomResolver[];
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
      const upgrade = (list: CustomResolver[]): CustomResolver[] => {
        const seen = new Set<string>();
        const out: CustomResolver[] = [];
        for (const r of list) {
          if (!r || typeof r.url !== 'string' || !r.url.includes('{doi}')) continue;
          const updated: CustomResolver = { ...r };
          if (updated.mode === 'html' && (!updated.selector || updated.selector === '#pdf')) {
            updated.selector = PDF_SELECTOR;
            updated.attribute = 'src';
          }
          const key = `${updated.method}|${updated.url}|${updated.selector}|${updated.automatic}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push(updated);
        }
        return out;
      };

      const automatic = upgrade(this.customResolversInZotero).find(r => r.automatic !== false)?.automatic ?? true;
      const sciNet = sciHubCustomResolver('https://sci-net.xyz/{doi}', automatic);

      let zoteroList = upgrade(this.customResolversInZotero);
      if (!zoteroList.some(r => r.url.startsWith('https://sci-net.xyz/'))) {
        zoteroList = [sciNet, ...zoteroList];
      }
      this.customResolversInZotero = zoteroList;

      let ownList = upgrade(this.customResolvers);
      if (!ownList.some(r => r.url.startsWith('https://sci-net.xyz/'))) {
        ownList = [sciNet, ...ownList];
      }
      this.customResolvers = ownList;

      Zotero.Prefs.set(versionKey, 2, true);
      Zotero.debug('[Sci-PDF] migrated legacy resolvers to selector ' + PDF_SELECTOR);
    } catch (e) {
      Zotero.logError(e as Error);
    }
  }

  private init() {
    this.customResolvers = this.customResolvers.filter(value => this.customResolversInZotero.findIndex(e => isCustomResolverEqual(e, value)));
  }

}