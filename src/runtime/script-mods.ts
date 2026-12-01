import { jv, nil, type JavaMethodHooks, type JavaNativeRegistry, type JavaValue, type SlrrJvm } from 'slrr-jvm';
import * as THREE from 'three';
import { normalizePath, type Assets } from '../assets';
import { renderMods, type RenderMods } from '../render/render-mods';

/** What a script mod receives: the game's Java VM, its method hooks and native registry. */
export interface ScriptModApi {
  readonly jvm: SlrrJvm;
  readonly hooks: JavaMethodHooks;
  readonly natives: JavaNativeRegistry;
  readonly jv: (type: string, value: unknown) => JavaValue;
  readonly nil: () => JavaValue;
  /** Name of the mod being set up (file path or function name). */
  readonly mod: string;
  /** Textures, materials, shaders and per-frame updates of the renderer (docs/render-mods.md). */
  readonly render: RenderMods;
  /** The game's three.js: build materials and textures with this instance, not another copy. */
  readonly three: typeof THREE;
  /** A path next to this mod's file: `path('water.png')` in `mods/water/index.js` is
   * `mods/water/water.png`. Page mods get the path unchanged. */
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

/**
 * Runs script mods before the game's Java starts, so their hooks see the first call:
 * first functions a page placed in `globalThis.slrrMods`, then `mods/<name>.js` and `mods/<name>/index.js`
 * in name order. `mods/` is the engine's own folder, which the host (dev server or standalone client)
 * shows in the asset catalog in place of the game folder's. A failing mod is reported and skipped.
 */
export async function loadScriptMods(jvm: SlrrJvm, assets: Assets, report: (level: 'info' | 'error', message: string) => void,
  importModule: (code: string, path: string) => Promise<{ default?: unknown }> = importFromText): Promise<string[]> {
  const loaded: string[] = [];
  renderMods.readFile = path => assets.read(path);
  renderMods.fileExists = path => assets.byPath.has(normalizePath(path));
  const run = async (mod: unknown, name: string) => {
    if (typeof mod !== 'function') { report('error', `Script mod ${name}: no default export function`); return; }
    const folder = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '';
    const api: ScriptModApi = { jvm, hooks: jvm.hooks, natives: jvm.natives, jv, nil, mod: name, render: renderMods, three: THREE,
      path: relative => folder + relative.replace(/^\.\//, ''), log: message => report('info', `[${name}] ${message}`) };
    try { await (mod as ScriptMod)(api); loaded.push(name); report('info', `Script mod loaded: ${name}`); }
    catch (error) { report('error', `Script mod ${name}: ${error instanceof Error ? error.message : String(error)}`); }
  };
  for (const [index, mod] of (globalThis.slrrMods ?? []).entries()) await run(mod, mod.name || `slrrMods[${index}]`);
  const files = [...assets.byPath.values()].map(asset => asset.path)
    // `mods/name.js` or `mods/name/index.js`; other scripts inside a mod folder are its own files.
    .filter(path => /^mods\/(?:[^/]+\.m?js|[^/]+\/index\.m?js)$/i.test(path))
    .sort((a, b) => a.localeCompare(b));
  for (const path of files) {
    let module: { default?: unknown };
    try { module = await importModule(new TextDecoder().decode(await assets.read(path)), path); }
    catch (error) { report('error', `Script mod ${path}: ${error instanceof Error ? error.message : String(error)}`); continue; }
    await run(module.default, path);
  }
  return loaded;
}

async function importFromText(code: string, path: string): Promise<{ default?: unknown }> {
  const url = URL.createObjectURL(new Blob([`${code}\n//# sourceURL=slrr-mod:///${path}`], { type: 'text/javascript' }));
  try { return await import(/* @vite-ignore */ url); }
  finally { URL.revokeObjectURL(url); }
}
