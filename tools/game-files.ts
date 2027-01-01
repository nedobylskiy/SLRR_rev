import { readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

export const defaultGameRoot = 'C:/Program Files (x86)/Steam/steamapps/common/Street Legal Racing Redline';
export const gameRoot = path.resolve(process.env.SLRR_GAME_ROOT ?? defaultGameRoot);

export async function walk(root: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) files.push(...await walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files.sort();
}

export function relativeGamePath(file: string) { return path.relative(gameRoot, file).replaceAll('\\', '/'); }

export async function safeGamePath(requested: string) {
  const base = await realpath(gameRoot);
  const target = await realpath(path.resolve(base, requested.replaceAll('\\', '/')));
  const relative = path.relative(base, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Path outside game root');
  return target;
}

/**
 * Engine mods (script and render mods) belong to this application, not to the game: they live in
 * `mods/` of the checkout (or SLRR_MODS_DIR) and appear in the game catalog under `mods/`, in place of
 * anything the game folder has there.
 */
export const modsRoot = path.resolve(process.env.SLRR_MODS_DIR ?? 'mods');
export const MODS_PREFIX = 'mods/';
export const isModPath = (relative: string) => relative.replaceAll('\\', '/').toLowerCase().startsWith(MODS_PREFIX);

/** Files of the mods folder as catalog paths (`mods/...`); none when the folder does not exist. */
export async function walkMods(): Promise<{ file: string, path: string }[]> {
  const files = await walk(modsRoot).catch(() => [] as string[]);
  return files.map(file => ({ file, path: MODS_PREFIX + path.relative(modsRoot, file).replaceAll('\\', '/') }));
}

export async function safeModPath(requested: string) {
  const base = await realpath(modsRoot);
  const target = await realpath(path.resolve(base, requested.replaceAll('\\', '/').slice(MODS_PREFIX.length)));
  const relative = path.relative(base, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Path outside mods folder');
  return target;
}
