/**
 * Engine mods: their manifests (mod.json), the settings they declare and the values the player
 * chose. The settings window and the debug panel draw every mod's settings from here; a mod reads
 * and watches its own values through `api.settings` (docs/script-mods.md).
 */

/** Where a setting is shown: the settings window, the debug panel, or both (the default). */
export type ModSettingPlace = 'both' | 'config' | 'debug';

interface SettingBase { key: string; label?: string; description?: string; show?: ModSettingPlace }
export type ModSetting =
  | SettingBase & { type: 'boolean'; default: boolean }
  | SettingBase & { type: 'number'; default: number; min: number; max: number; step?: number }
  | SettingBase & { type: 'select'; default: string; options: { value: string; label: string }[] }
  | SettingBase & { type: 'color'; default: string }
  | SettingBase & { type: 'text'; default: string };
export type ModSettingValue = boolean | number | string;

/** What mod.json holds. Only `name` is required; `id` is the mod's folder name. */
export interface ModManifest {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  /** Game version the mod was made for, as the author wrote it ("2.2.1"). */
  gameVersion: string;
  /** Entry script, relative to the mod folder. */
  main: string;
  /** Whether the mod runs until the player switches it off; `false` ships it switched off. */
  enabled: boolean;
  settings: ModSetting[];
}

/** The game version this engine plays: stock Street Legal Racing Redline 2.2.1. */
export const ENGINE_GAME_VERSION = '2.2.1';

/** True when a mod made for `target` is expected to work; an empty target or `*` means any version. */
export function gameVersionMatches(target: string, game = ENGINE_GAME_VERSION): boolean {
  const wanted = target.trim();
  if (!wanted || wanted === '*') return true;
  // "2.2" covers 2.2.x, "2.2.1" exactly that version, "2.2.x"/"2.2.*" spell the same thing.
  const parts = wanted.replace(/\.[x*]$/i, '').split('.'), actual = game.split('.');
  return parts.every((part, i) => part === actual[i]);
}

const KEY = /^[A-Za-z_][\w.-]{0,63}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const text = (value: unknown, limit = 2000) => typeof value === 'string' ? value.slice(0, limit) : '';

/** Settings as a mod declares them, checked; anything malformed is reported and left out. */
export function parseSettings(value: unknown, problems: string[] = []): ModSetting[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) { problems.push('settings must be a list'); return []; }
  const result: ModSetting[] = [], seen = new Set<string>();
  for (const [index, raw] of value.entries()) {
    const entry = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const key = entry.key, where = `settings[${index}]`;
    if (typeof key !== 'string' || !KEY.test(key)) { problems.push(`${where}: key must be a name like "radius"`); continue; }
    if (seen.has(key)) { problems.push(`${where}: duplicate key "${key}"`); continue; }
    const show = entry.show === 'config' || entry.show === 'debug' ? entry.show : 'both';
    const base = { key, label: text(entry.label, 120) || key, description: text(entry.description), show } as const;
    let setting: ModSetting | undefined;
    switch (entry.type) {
      case 'boolean': setting = { ...base, type: 'boolean', default: entry.default === true }; break;
      case 'number': {
        const min = Number(entry.min), max = Number(entry.max), step = entry.step === undefined ? undefined : Number(entry.step);
        if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) { problems.push(`${where} "${key}": number needs min < max`); break; }
        if (step !== undefined && !(step > 0)) { problems.push(`${where} "${key}": step must be positive`); break; }
        const fallback = typeof entry.default === 'number' && Number.isFinite(entry.default) ? entry.default : min;
        setting = { ...base, type: 'number', min, max, step, default: Math.min(max, Math.max(min, fallback)) }; break;
      }
      case 'select': {
        const options = Array.isArray(entry.options) ? entry.options.flatMap(option => {
          if (typeof option === 'string') return [{ value: option, label: option }];
          const o = option && typeof option === 'object' ? option as Record<string, unknown> : {};
          return typeof o.value === 'string' ? [{ value: o.value, label: text(o.label, 120) || o.value }] : [];
        }) : [];
        if (!options.length) { problems.push(`${where} "${key}": select needs options`); break; }
        const fallback = options.some(o => o.value === entry.default) ? entry.default as string : options[0].value;
        setting = { ...base, type: 'select', options, default: fallback }; break;
      }
      case 'color': setting = { ...base, type: 'color', default: typeof entry.default === 'string' && COLOR.test(entry.default) ? entry.default.toLowerCase() : '#ffffff' }; break;
      case 'text': setting = { ...base, type: 'text', default: text(entry.default, 500) }; break;
      default: problems.push(`${where} "${key}": type must be boolean, number, select, color or text`);
    }
    if (setting) { result.push(setting); seen.add(key); }
  }
  return result;
}

/** mod.json of the folder `id`, checked. Throws when it is not a usable manifest. */
export function parseManifest(id: string, json: string, problems: string[] = []): ModManifest {
  let raw: unknown;
  try { raw = JSON.parse(json); } catch (error) { throw new Error(`mod.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('mod.json must be an object');
  const m = raw as Record<string, unknown>;
  const name = text(m.name, 120).trim();
  if (!name) throw new Error('mod.json needs a "name"');
  const main = (text(m.main, 200) || 'index.js').replace(/^\.\//, '');
  if (!/\.m?js$/i.test(main) || main.split('/').some(part => part === '..' || part === '') ) throw new Error(`mod.json "main" must be a script inside the mod folder, got "${main}"`);
  return { id, name, description: text(m.description), author: text(m.author, 200), version: text(m.version, 40),
    gameVersion: text(m.gameVersion, 40), main, enabled: m.enabled !== false, settings: parseSettings(m.settings, problems) };
}

/** A value for `setting`, or its default when `value` does not fit. */
export function normalizeSetting(setting: ModSetting, value: unknown): ModSettingValue {
  switch (setting.type) {
    case 'boolean': return typeof value === 'boolean' ? value : setting.default;
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return setting.default;
      const clamped = Math.min(setting.max, Math.max(setting.min, value));
      if (!setting.step) return clamped;
      // Snapped to the step; toPrecision drops float noise such as 0.45000000000000007.
      return Math.min(setting.max, Number((setting.min + Math.round((clamped - setting.min) / setting.step) * setting.step).toPrecision(12)));
    }
    case 'select': return setting.options.some(o => o.value === value) ? value as string : setting.default;
    case 'color': return typeof value === 'string' && COLOR.test(value) ? value.toLowerCase() : setting.default;
    case 'text': return typeof value === 'string' ? value.slice(0, 500) : setting.default;
  }
}

export type ModState = 'loaded' | 'failed' | 'disabled' | 'pending';
export interface ModEntry {
  readonly manifest: ModManifest;
  state: ModState;
  error?: string;
  /** Problems with mod.json that did not stop the mod: a skipped setting, another game version. */
  readonly warnings: string[];
  readonly values: Record<string, ModSettingValue>;
}

/** Storage the registry keeps values in; the browser's localStorage by default. */
export interface ModStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
const browserStorage = (): ModStorage | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

type ChangeListener = (key: string, value: ModSettingValue) => void;

export class ModRegistry {
  private entries = new Map<string, ModEntry>();
  private listeners = new Set<() => void>();
  private changeListeners = new Map<string, Set<ChangeListener>>();
  constructor(private storage: () => ModStorage | undefined = browserStorage) {}

  get mods(): ModEntry[] { return [...this.entries.values()]; }
  get(id: string) { return this.entries.get(id); }

  /** Forget every mod: a new game start loads them again. Saved values stay in storage. */
  reset() { this.entries.clear(); this.changeListeners.clear(); this.emit(); }

  add(manifest: ModManifest, state: ModState = 'pending', warnings: string[] = []): ModEntry {
    const entry: ModEntry = { manifest: { ...manifest, settings: [] }, state, warnings, values: {} };
    this.entries.set(manifest.id, entry);
    this.define(manifest.id, manifest.settings);
    return entry;
  }

  setState(id: string, state: ModState, error?: string) {
    const entry = this.entries.get(id); if (!entry) return;
    entry.state = state; entry.error = error; this.emit();
  }

  /** Add settings to a mod (mod.json's, or ones the mod declares at run time); a known key is replaced. */
  define(id: string, settings: ModSetting[]) {
    const entry = this.entries.get(id); if (!entry) throw new Error(`Unknown mod ${id}`);
    const saved = this.saved(id);
    for (const setting of settings) {
      const list = entry.manifest.settings, at = list.findIndex(s => s.key === setting.key);
      if (at >= 0) list[at] = setting; else list.push(setting);
      entry.values[setting.key] = normalizeSetting(setting, setting.key in saved ? saved[setting.key] : setting.default);
    }
    this.emit();
  }

  value(id: string, key: string): ModSettingValue | undefined { return this.entries.get(id)?.values[key]; }

  set(id: string, key: string, value: unknown) {
    const entry = this.entries.get(id), setting = entry?.manifest.settings.find(s => s.key === key);
    if (!entry || !setting) throw new Error(`Unknown setting ${id}.${key}`);
    const next = normalizeSetting(setting, value);
    if (entry.values[key] === next) return;
    entry.values[key] = next;
    this.save(id, entry);
    for (const listener of this.changeListeners.get(id) ?? []) {
      try { listener(key, next); } catch (error) { console.error(`Mod ${id} setting listener:`, error); }
    }
    this.emit();
  }

  /** Every setting of the mod back to its default. */
  resetSettings(id: string) {
    const entry = this.entries.get(id); if (!entry) return;
    for (const setting of entry.manifest.settings) this.set(id, setting.key, setting.default);
  }

  onChange(id: string, listener: ChangeListener): () => void {
    let set = this.changeListeners.get(id); if (!set) this.changeListeners.set(id, set = new Set());
    set.add(listener);
    return () => { set!.delete(listener); };
  }

  /** Called whenever mods, their state or a value change (the settings UI redraws). */
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }

  /** Whether the mod runs: the player's choice, else mod.json's `enabled`. Applies from the next game start. */
  enabled(id: string): boolean {
    const choice = this.choices()[id];
    return typeof choice === 'boolean' ? choice : this.entries.get(id)?.manifest.enabled ?? true;
  }
  setEnabled(id: string, enabled: boolean) {
    const choices = this.choices(); choices[id] = enabled;
    try { this.storage()?.setItem(ENABLED_KEY, JSON.stringify(choices)); } catch { /* Kept for this session only. */ }
    this.emit();
  }

  private choices(): Record<string, unknown> {
    try {
      const value: unknown = JSON.parse(this.storage()?.getItem(ENABLED_KEY) ?? '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    } catch { return {}; }
  }
  private saved(id: string): Record<string, unknown> {
    try {
      const value: unknown = JSON.parse(this.storage()?.getItem(SETTINGS_KEY + id) ?? '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    } catch { return {}; }
  }
  private save(id: string, entry: ModEntry) {
    try { this.storage()?.setItem(SETTINGS_KEY + id, JSON.stringify({ ...this.saved(id), ...entry.values })); }
    catch { /* The value still applies until the page closes. */ }
  }
  private emit() { for (const listener of this.listeners) listener(); }
}

const SETTINGS_KEY = 'slrr-mod-settings:', ENABLED_KEY = 'slrr-mods-enabled';

/** The registry the game, the settings window and the debug panel share. */
export const modRegistry = new ModRegistry();
