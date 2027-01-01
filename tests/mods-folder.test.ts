import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('engine mods come from the application folder as mods/... and cannot reach outside it', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slrr-mods-'));
  try {
    await mkdir(path.join(dir, 'mods', 'water'), { recursive: true });
    await writeFile(path.join(dir, 'mods', 'water', 'index.js'), 'export default () => {};');
    await writeFile(path.join(dir, 'mods', 'fines.js'), 'export default () => {};');
    await writeFile(path.join(dir, 'secret.txt'), 'outside');
    process.env.SLRR_MODS_DIR = path.join(dir, 'mods');
    const files = await import('../tools/game-files');
    assert.deepEqual((await files.walkMods()).map(m => m.path), ['mods/fines.js', 'mods/water/index.js']);
    assert.ok(files.isModPath('mods/water/index.js') && files.isModPath('MODS\\fines.js') && !files.isModPath('maps/mods/x.js'));
    assert.equal(await files.safeModPath('mods/water/index.js'), await import('node:fs/promises').then(fs => fs.realpath(path.join(dir, 'mods', 'water', 'index.js'))));
    await assert.rejects(files.safeModPath('mods/../secret.txt'), /outside mods folder/);
  } finally {
    delete process.env.SLRR_MODS_DIR;
    await rm(dir, { recursive: true, force: true });
  }
});
