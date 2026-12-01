import test from 'node:test';
import assert from 'node:assert/strict';
import { SlrrJvm, jv } from 'slrr-jvm';
import { Assets } from '../src/assets';
import { loadScriptMods, type ScriptMod } from '../src/runtime/script-mods';

const source = `package game; class Garage { int price(int base) { return base; } }`;

test('script mods from the page and from mods/*.js hook Java before it runs; a broken mod is skipped', async () => {
  const files: Record<string, string> = {
    'mods/b-discount.js': 'export default ({ hooks, jv }) => { hooks.after("game.Garage.price", (call, r) => jv("int", r.value - 1)); };',
    'mods/a-double.js': 'export default ({ hooks, jv }) => { hooks.after("game.Garage.price", (call, r) => jv("int", r.value * 2)); };',
    'mods/broken.js': 'export default () => { throw new Error("boom"); };',
    'mods/readme.txt': 'not a mod',
    'mods/c-folder/index.js': 'export default ({ path, log }) => { log(path("water.png")); };',
    'mods/c-folder/helper.js': 'export default () => { throw new Error("helpers are not mods"); };',
  };
  const assets = new Assets(Object.keys(files).map(path => ({ path, size: files[path].length })), async path => new TextEncoder().encode(files[path]));
  const jvm = new SlrrJvm({ resolveImport: ({ className }) => className === 'game.Garage' ? { path: 'Garage.java', source } : null });
  const page: ScriptMod = function tax({ hooks, jv }) { hooks.before('game.Garage.price(int)', call => { call.args[0] = jv('int', Number(call.args[0].value) + 10); }); };
  globalThis.slrrMods = [page];
  const events: string[] = [];
  // Node cannot import blob: URLs; evaluate the module text through a data: URL instead.
  const loaded = await loadScriptMods(jvm, assets, (level, message) => events.push(`${level}:${message}`),
    code => import(`data:text/javascript,${encodeURIComponent(code)}`));
  delete globalThis.slrrMods;
  assert.deepEqual(loaded, ['tax', 'mods/a-double.js', 'mods/b-discount.js', 'mods/c-folder/index.js']);
  assert.ok(events.includes('info:[mods/c-folder/index.js] mods/c-folder/water.png'), 'path() resolves next to the mod');
  assert.ok(events.includes('error:Script mod mods/broken.js: boom'));
  await jvm.loadClass('game.Garage');
  // Hooks nest in load order: b-discount(a-double(tax(price))). (100 + 10) * 2 - 1.
  assert.equal((await jvm.invokeAsync(jvm.construct('game.Garage', []), 'price', [jv('int', 100)])).value, 219);
});
