import type { Asset } from '../assets';

/**
 * Engine mods for the online page: the web build publishes the repository's `mods/` folder next to
 * the page together with `mods/index.json` (vite.config.ts), and a game folder opened in the browser
 * gets them downloaded from there. Local hosts (dev server, standalone client) put their own `mods`
 * folder into the catalog instead, so this is only for a catalog the page builds itself.
 */
export const MODS_PREFIX = 'mods/';
export const isModPath = (path: string) => path.replaceAll('\\', '/').toLowerCase().startsWith(MODS_PREFIX);

/** The published mod files as catalog entries; none when the site has no mods or is unreachable. */
export async function downloadableMods(base: URL, fetcher: typeof fetch = fetch): Promise<Asset[]> {
  try {
    const response = await fetcher(new URL('index.json', base), { cache: 'no-store' });
    if (!response.ok) return [];
    const list: unknown = await response.json();
    if (!Array.isArray(list)) return [];
    return list.filter((entry): entry is Asset => typeof entry?.path === 'string' && typeof entry?.size === 'number'
      && isModPath(entry.path) && !entry.path.split('/').includes('..'));
  } catch { return []; }
}

/**
 * The game folder's files with the published mods in place of anything it has under `mods/`;
 * reads of a mod path download it from `base`.
 */
export function withDownloadedMods(files: Asset[], read: (path: string) => Promise<Uint8Array>, mods: Asset[], base: URL,
  fetcher: typeof fetch = fetch): { files: Asset[], read: (path: string) => Promise<Uint8Array> } {
  if (!mods.length) return { files, read };
  return {
    files: [...files.filter(file => !isModPath(file.path)), ...mods],
    read: async path => {
      if (!isModPath(path)) return read(path);
      const relative = path.replaceAll('\\', '/').slice(MODS_PREFIX.length).split('/').map(encodeURIComponent).join('/');
      const response = await fetcher(new URL(relative, base), { cache: 'no-store' });
      if (!response.ok) throw new Error(`Mod file ${path}: HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}
