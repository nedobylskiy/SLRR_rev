import { jv, nil, type JavaMethodHooks, type JavaNativeRegistry, type JavaValue, type SlrrJvm } from 'slrr-jvm';
import * as THREE from 'three';
import { normalizePath, type Assets } from '../assets';
import { renderMods, type RenderMods } from '../render/render-mods';
import { ModOsdHost, type ModOsd } from '../osd/mod-osd';
import { worldMods, type ModWorld } from '../render/world-mods';
import { ENGINE_GAME_VERSION, gameVersionMatches, modRegistry, parseManifest, parseSettings,
  type ModManifest, type ModRegistry, type ModSettingValue } from './mod-settings';

/** A mod's own settings: declared in mod.json (or with `define`), shown in the settings window and
 * the debug panel, saved per player. */
export interface ModSettingsApi {
  get(key: string): ModSettingValue | undefined;
  set(key: string, value: ModSettingValue): void;
  /** Every value by key. */
  values(): Record<string, ModSettingValue>;
  /** Called after the player (or the mod) changes a value. Returns a function that stops it. */
  onChange(listener: (key: string, value: ModSettingValue) => void): () => void;
  /** Declare more settings at run time, in the same form as mod.json's `settings`. */
  define(settings: unknown[]): void;
}

/** A mod's saved data: any JSON value under a key of its own, kept in the browser's storage. */
export interface ModStorageApi {
  get<T = unknown>(key: string): T | undefined;
  set(key: string, value: unknown): void;
  remove(key: string): void;
  keys(): string[];
}

/** localStorage for one mod (keys `slrr-mod-data:<mod>:<key>`); a page without storage keeps data in memory. */
export function modStorage(id: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> | undefined = globalThis.localStorage): ModStorageApi {
  const prefix = `slrr-mod-data:${id}:`, memory = new Map<string, string>();
  const read = (key: string) => { try { return storage ? storage.getItem(prefix + key) : memory.get(key) ?? null; } catch { return memory.get(key) ?? null; } };
  return {
    get: key => { const text = read(key); if (text === null) return undefined; try { return JSON.parse(text); } catch { return undefined; } },
    set: (key, value) => {
      const text = JSON.stringify(value);
      try { if (storage) storage.setItem(prefix + key, text); else memory.set(key, text); }
      catch (error) { memory.set(key, text); throw new Error(`Mod ${id}: could not save ${key}: ${message(error)}`); }
    },
    remove: key => { memory.delete(key); try { storage?.removeItem(prefix + key); } catch { /* memory copy is gone */ } },
    keys: () => {
      const keys = new Set(memory.keys());
      try { if (storage) for (let i = 0; i < storage.length; i++) { const key = storage.key(i); if (key?.startsWith(prefix)) keys.add(key.slice(prefix.length)); } } catch { /* only memory */ }
      return [...keys].sort();
    },
  };
}

/** What a script mod receives: the game's Java VM, its method hooks and native registry. */
export interface ScriptModApi {
  readonly jvm: SlrrJvm;
  readonly hooks: JavaMethodHooks;
  readonly natives: JavaNativeRegistry;
  readonly jv: (type: string, value: unknown) => JavaValue;
  readonly nil: () => JavaValue;
  /** The mod's id: its folder name (or the function name of a page mod). */
  readonly mod: string;
  /** The mod's mod.json, checked and with defaults filled in. */
  readonly manifest: Readonly<ModManifest>;
  readonly settings: ModSettingsApi;
  /** Text, rectangles, images and buttons over the game (src/osd/mod-osd.ts). */
  readonly osd: ModOsd;
  /** Place the game's objects and cars in the loaded map, move them, edit mode with a gizmo (docs/script-mods.md, "The world"). */
  readonly world: ModWorld;
  /** Data the mod keeps between sessions (JSON values), per player like its settings. */
  readonly storage: ModStorageApi;
  /** Textures, materials, shaders and per-frame updates of the renderer (docs/render-mods.md). */
  readonly render: RenderMods;
  /** The game's three.js: build materials and textures with this instance, not another copy. */
  readonly three: typeof THREE;
  /** A path inside this mod's folder: `path('water.png')` in `mods/water/` is `mods/water/water.png`.
   * Page mods get the path unchanged. */
  path(relative: string): string;
  /** Writes to the game's Java event log. */
  log(message: string): void;
}

/** A mod: a function, or a module whose default export is that function. It may be async. */
export type ScriptMod = (api: ScriptModApi) => void | Promise<void>;

declare global {
  // eslint-disable-next-line no-var
  var slrrMods: ScriptMod[] | undefined;
}

export const SCRIPT_MOD_FOLDER = 'mods/';

/** The OSD layer every mod draws on; the page attaches it to the game viewport. */
export const modOsdHost = new ModOsdHost();

const blankManifest = (id: string): ModManifest => ({ id, name: id, description: '', author: '', version: '', gameVersion: '', main: '', enabled: true, settings: [] });
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/**
 * Runs script mods before the game's Java starts, so their hooks see the first call: first functions
 * a page placed in `globalThis.slrrMods`, then every `mods/<id>/` folder with a `mod.json`, in folder
 * name order. `mods/` is the engine's own folder, which the host (dev server, standalone client or
 * online page) shows in the asset catalog. A failing mod is reported and skipped; a mod the player
 * switched off is listed but not run.
 */
export async function loadScriptMods(jvm: SlrrJvm, assets: Assets, report: (level: 'info' | 'error', message: string) => void,
  importModule: (code: string, path: string) => Promise<{ default?: unknown }> = importFromText,
  registry: ModRegistry = modRegistry, osdHost: ModOsdHost = modOsdHost): Promise<string[]> {
  const loaded: string[] = [];
  renderMods.readFile = path => assets.read(path);
  renderMods.fileExists = path => assets.byPath.has(normalizePath(path));
  osdHost.clear(); osdHost.setFileReader(path => assets.read(path));
  worldMods.reset();
  registry.reset();
  const fail = (id: string, text: string) => { registry.setState(id, 'failed', text); report('error', `Script mod ${id}: ${text}`); };
  const run = async (mod: unknown, manifest: ModManifest, folder: string) => {
    const id = manifest.id;
    if (typeof mod !== 'function') { fail(id, 'no default export function'); return; }
    const settings: ModSettingsApi = {
      get: key => registry.value(id, key),
      set: (key, value) => registry.set(id, key, value),
      values: () => ({ ...registry.get(id)?.values }),
      onChange: listener => registry.onChange(id, listener),
      define: list => {
        const problems: string[] = [];
        registry.define(id, parseSettings(list, problems));
        for (const problem of problems) report('error', `Script mod ${id}: ${problem}`);
      },
    };
    const api: ScriptModApi = { jvm, hooks: jvm.hooks, natives: jvm.natives, jv, nil, mod: id, manifest, settings, osd: osdHost.forMod(id),
      world: worldMods.forMod(id), storage: modStorage(id), render: renderMods, three: THREE, path: relative => folder + relative.replace(/^\.\//, ''), log: text => report('info', `[${id}] ${text}`) };
    try {
      await (mod as ScriptMod)(api);
      loaded.push(id); registry.setState(id, 'loaded');
      report('info', `Script mod loaded: ${manifest.name}${manifest.version ? ' ' + manifest.version : ''} (${id})`);
    } catch (error) { fail(id, message(error)); }
  };
  for (const [index, mod] of (globalThis.slrrMods ?? []).entries()) {
    const manifest = { ...blankManifest(mod.name || `slrrMods[${index}]`), description: 'Added by the page' };
    registry.add(manifest);
    await run(mod, manifest, '');
  }
  const paths = [...assets.byPath.values()].map(asset => asset.path);
  const manifests = new Map<string, string>(); // folder name -> its mod.json
  for (const path of paths) { const match = /^mods\/([^/]+)\/mod\.json$/i.exec(path); if (match) manifests.set(match[1], path); }
  // Scripts that look like mods but have no mod.json: say why they do not run.
  for (const path of paths) {
    const folder = /^mods\/([^/]+)\/index\.m?js$/i.exec(path);
    if (/^mods\/[^/]+\.m?js$/i.test(path)) report('error', `Script mod ${path}: a mod needs its own folder with a mod.json (mods/<name>/mod.json)`);
    else if (folder && !manifests.has(folder[1])) report('error', `Script mod mods/${folder[1]}/: no mod.json, skipped`);
  }
  for (const [id, manifestPath] of [...manifests].sort(([a], [b]) => a.localeCompare(b))) {
    const folder = `mods/${id}/`, problems: string[] = [];
    let manifest: ModManifest;
    try { manifest = parseManifest(id, new TextDecoder().decode(await assets.read(manifestPath)), problems); }
    catch (error) { registry.add(blankManifest(id), 'failed'); fail(id, message(error)); continue; }
    if (manifest.gameVersion && !gameVersionMatches(manifest.gameVersion))
      problems.push(`made for game ${manifest.gameVersion}, this engine plays ${ENGINE_GAME_VERSION}`);
    registry.add(manifest, 'pending', problems);
    for (const problem of problems) report('error', `Script mod ${id}: ${problem}`);
    if (!registry.enabled(id)) { registry.setState(id, 'disabled'); report('info', `Script mod ${id}: switched off`); continue; }
    const entry = folder + manifest.main;
    if (!assets.byPath.has(normalizePath(entry))) { fail(id, `missing ${manifest.main}`); continue; }
    let module: { default?: unknown };
    try { module = await importModule(new TextDecoder().decode(await assets.read(entry)), entry); }
    catch (error) { fail(id, message(error)); continue; }
    await run(module.default, manifest, folder);
  }
  return loaded;
}

async function importFromText(code: string, path: string): Promise<{ default?: unknown }> {
  const url = URL.createObjectURL(new Blob([`${code}\n//# sourceURL=slrr-mod:///${path}`], { type: 'text/javascript' }));
  try { return await import(/* @vite-ignore */ url); }
  finally { URL.revokeObjectURL(url); }
}
