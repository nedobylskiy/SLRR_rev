import test from 'node:test';
import assert from 'node:assert/strict';
import { SlrrJvm, jv } from 'slrr-jvm';
import { Assets } from '../src/assets';
import { loadScriptMods, type ScriptMod } from '../src/runtime/script-mods';
import { ModRegistry, type ModStorage } from '../src/runtime/mod-settings';

const source = `package game; class Garage { int price(int base) { return base; } }`;
const manifest = (name: string, extra: Record<string, unknown> = {}) => JSON.stringify({ name, author: 'tester', version: '1.0', gameVersion: '2.2.1', ...extra });
const memoryStorage = (): ModStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } };
};

test('script mods from the page and from mods/<id>/ folders with mod.json hook Java before it runs', async () => {
  const files: Record<string, string> = {
    'mods/b-discount/mod.json': manifest('Discount'),
    'mods/b-discount/index.js': 'export default ({ hooks, jv }) => { hooks.after("game.Garage.price", (call, r) => jv("int", r.value - 1)); };',
    'mods/a-double/mod.json': manifest('Double', { main: 'src/main.js' }),
    'mods/a-double/src/main.js': 'export default ({ hooks, jv }) => { hooks.after("game.Garage.price", (call, r) => jv("int", r.value * 2)); };',
    'mods/broken/mod.json': manifest('Broken'),
    'mods/broken/index.js': 'export default () => { throw new Error("boom"); };',
    'mods/bad-json/mod.json': '{ name: ',
    'mods/no-manifest/index.js': 'export default () => { throw new Error("must not run"); };',
    'mods/loose.js': 'export default () => { throw new Error("must not run"); };',
    'mods/old-game/mod.json': manifest('Old', { gameVersion: '1.0' }),
    'mods/old-game/index.js': 'export default ({ path, log, manifest }) => { log(path("water.png") + " " + manifest.name); };',
    'mods/off/mod.json': manifest('Off by default', { enabled: false }),
    'mods/off/index.js': 'export default () => { throw new Error("switched off"); };',
    'mods/readme.txt': 'not a mod',
  };
  const assets = new Assets(Object.keys(files).map(path => ({ path, size: files[path].length })), async path => new TextEncoder().encode(files[path]));
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className === 'game.Garage' ? { path: 'Garage.java', source } : null });
  const page: ScriptMod = function tax({ hooks, jv }) { hooks.before('game.Garage.price(int)', call => { call.args[0] = jv('int', Number(call.args[0].value) + 10); }); };
  globalThis.slrrMods = [page];
  const events: string[] = [], registry = new ModRegistry(memoryStorage);
  // Node cannot import blob: URLs; evaluate the module text through a data: URL instead.
  const loaded = await loadScriptMods(jvm, assets, (level, message) => events.push(`${level}:${message}`),
    code => import(`data:text/javascript,${encodeURIComponent(code)}`), registry);
  delete globalThis.slrrMods;
  assert.deepEqual(loaded, ['tax', 'a-double', 'b-discount', 'old-game']);
  assert.ok(events.includes('info:[old-game] mods/old-game/water.png Old'), 'path() resolves inside the mod folder');
  assert.ok(events.includes('error:Script mod broken: boom'));
  assert.ok(events.some(e => /^error:Script mod bad-json: mod.json is not valid JSON/.test(e)));
  assert.ok(events.includes('error:Script mod mods/no-manifest/: no mod.json, skipped'));
  assert.ok(events.some(e => e.startsWith('error:Script mod mods/loose.js: a mod needs its own folder')));
  assert.ok(events.includes('error:Script mod old-game: made for game 1.0, this engine plays 2.2.1'));
  assert.deepEqual(registry.mods.map(m => [m.manifest.id, m.state]),
    [['tax', 'loaded'], ['a-double', 'loaded'], ['b-discount', 'loaded'], ['bad-json', 'failed'], ['broken', 'failed'], ['off', 'disabled'], ['old-game', 'loaded']]);
  assert.equal(registry.get('b-discount')!.manifest.author, 'tester');
  await jvm.loadClass('game.Garage');
  // Hooks nest in load order: b-discount(a-double(tax(price))). (100 + 10) * 2 - 1.
  assert.equal((await jvm.invokeAsync(jvm.construct('game.Garage', []), 'price', [jv('int', 100)])).value, 219);
});

test('a mod reads, watches and declares its settings; values are saved per player', async () => {
  const files: Record<string, string> = {
    'mods/grass/mod.json': manifest('Grass', { settings: [
      { key: 'radius', type: 'number', min: 10, max: 100, step: 5, default: 50 },
      { key: 'color', type: 'color', default: '#A0A86C', show: 'config' },
      { key: 'mode', type: 'select', options: ['cross', { value: 'star', label: 'Star' }], default: 'star' },
      { key: 'broken', type: 'number', min: 5, max: 1 },
    ] }),
    'mods/grass/index.js': `export default ({ settings, log }) => {
      settings.define([{ key: 'wind', type: 'boolean', default: true, show: 'debug' }]);
      settings.onChange((key, value) => log(key + '=' + value));
      log('radius ' + settings.get('radius') + ' wind ' + settings.get('wind'));
    };`,
  };
  const assets = new Assets(Object.keys(files).map(path => ({ path, size: files[path].length })), async path => new TextEncoder().encode(files[path]));
  const storage = memoryStorage();
  storage.setItem('slrr-mod-settings:grass', JSON.stringify({ radius: 72, color: 'nope' }));
  const registry = new ModRegistry(() => storage), events: string[] = [];
  await loadScriptMods(new SlrrJvm({ resolveImport: () => null }), assets, (level, message) => events.push(`${level}:${message}`),
    code => import(`data:text/javascript,${encodeURIComponent(code)}`), registry);
  assert.ok(events.includes('info:[grass] radius 70 wind true'), 'a saved value is snapped to the step; a declared default fills the rest');
  assert.ok(events.includes('error:Script mod grass: settings[3] "broken": number needs min < max'));
  const mod = registry.get('grass')!;
  assert.deepEqual(mod.manifest.settings.map(s => [s.key, s.show]), [['radius', 'both'], ['color', 'config'], ['mode', 'both'], ['wind', 'debug']]);
  assert.deepEqual(mod.values, { radius: 70, color: '#a0a86c', mode: 'star', wind: true });
  registry.set('grass', 'radius', 500);
  registry.set('grass', 'mode', 'unknown');
  assert.deepEqual(events.slice(-1), ['info:[grass] radius=100'], 'clamped; an unknown option keeps the value and fires nothing');
  assert.deepEqual(JSON.parse(storage.data.get('slrr-mod-settings:grass')!), { radius: 100, color: '#a0a86c', mode: 'star', wind: true });
  registry.resetSettings('grass');
  assert.equal(registry.value('grass', 'radius'), 50);
  registry.setEnabled('grass', false);
  assert.equal(registry.enabled('grass'), false);
  assert.deepEqual(JSON.parse(storage.data.get('slrr-mods-enabled')!), { grass: false });
});

test('a mod made for another game version is flagged, not refused', async () => {
  const { gameVersionMatches } = await import('../src/runtime/mod-settings');
  for (const target of ['', '*', '2', '2.2', '2.2.x', '2.2.*', '2.2.1']) assert.ok(gameVersionMatches(target, '2.2.1'), target);
  for (const target of ['2.3', '2.2.0', '1', '2.2.1.5']) assert.ok(!gameVersionMatches(target, '2.2.1'), target);
  const { normalizeSetting } = await import('../src/runtime/mod-settings');
  assert.equal(normalizeSetting({ key: 'h', type: 'number', min: 0.15, max: 1.5, step: 0.05, default: 0.45 }, 0.45), 0.45, 'no float noise from the step');
});
