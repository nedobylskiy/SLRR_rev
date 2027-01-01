import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadableMods, withDownloadedMods } from '../src/runtime/online-mods';

test('the online page downloads published mods in place of the game folder mods', async () => {
  const base = new URL('https://example.test/slrr/mods/');
  const requested: string[] = [];
  const site: Record<string, string> = {
    'https://example.test/slrr/mods/index.json': JSON.stringify([
      { path: 'mods/water/index.js', size: 10 }, { path: 'mods/grass%20pack/index.js', size: 3 },
      { path: 'maps/evil.js', size: 1 }, { path: 'mods/../secret.js', size: 1 }, { nope: true },
    ]),
    'https://example.test/slrr/mods/water/index.js': 'export default () => {};',
  };
  const fetcher = (async (url: URL | string) => {
    requested.push(String(url));
    const body = site[String(url)];
    return body === undefined ? new Response('missing', { status: 404 }) : new Response(body);
  }) as typeof fetch;

  const mods = await downloadableMods(base, fetcher);
  assert.deepEqual(mods.map(m => m.path), ['mods/water/index.js', 'mods/grass%20pack/index.js']);

  const game = [{ path: 'maps/track.rpk', size: 5 }, { path: 'mods/old/index.js', size: 1 }];
  const catalog = withDownloadedMods(game, async path => new TextEncoder().encode(`game:${path}`), mods, base, fetcher);
  assert.deepEqual(catalog.files.map(f => f.path), ['maps/track.rpk', 'mods/water/index.js', 'mods/grass%20pack/index.js']);
  assert.equal(new TextDecoder().decode(await catalog.read('maps/track.rpk')), 'game:maps/track.rpk');
  assert.equal(new TextDecoder().decode(await catalog.read('mods/water/index.js')), 'export default () => {};');
  await assert.rejects(catalog.read('mods/grass%20pack/index.js'), /HTTP 404/);
  assert.ok(requested.includes('https://example.test/slrr/mods/grass%2520pack/index.js'), 'path segments are URL-encoded');

  assert.deepEqual(await downloadableMods(base, (async () => new Response('', { status: 404 })) as typeof fetch), []);
  assert.deepEqual(await downloadableMods(base, (async () => { throw new Error('offline'); }) as typeof fetch), []);
  assert.equal(withDownloadedMods(game, async () => new Uint8Array(), [], base).files, game, 'no published mods: the folder stays as is');
});
