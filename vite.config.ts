import { defineConfig, type Plugin } from 'vite';
import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { gameRoot, walk, relativeGamePath, safeGamePath, walkMods, safeModPath, isModPath } from './tools/game-files';

const audioTypes: Record<string, string> = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };
const allowed = new Set(['.rpk', '.rdb', '.scx', '.scy', '.bon', '.skl', '.matrixdata', '.class', '.java', '.cfg', '.tex', '.ptx', '.dds', '.png', '.jpg', '.jpeg', '.tga', '.bmp', '.trc', '.walk', '.rest', ...Object.keys(audioTypes)]);
// Engine mods (tools/game-files.ts modsRoot) may also hold their scripts and data.
const modAllowed = new Set([...allowed, '.js', '.mjs', '.json']);
function gameAssets(): Plugin {
  const videos = new Map<string, Promise<Buffer>>();
  function browserVideo(requested: string) {
    let video = videos.get(requested);
    if (!video) {
      video = (async () => {
        const binary = ffmpegPath;
        if (!binary) throw new Error('FFmpeg unavailable');
        const source = await safeGamePath(requested);
        if (!/\.(avi|mp4|webm)$/i.test(source)) throw new Error('Unsupported video source');
        return new Promise<Buffer>((resolve, reject) => {
          const child = spawn(binary, ['-hide_banner', '-loglevel', 'error', '-i', source,
            '-vf', 'fps=15,scale=1280:720', '-an', '-c:v', 'libvpx-vp9', '-deadline', 'realtime',
            '-cpu-used', '8', '-b:v', '950k', '-f', 'webm', 'pipe:1'], { windowsHide: true });
          const chunks: Buffer[] = []; let size = 0;
          child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 32 * 1024 * 1024) child.kill(); else chunks.push(chunk); });
          child.on('error', reject);
          child.on('close', code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`Video conversion failed (${code})`)));
        });
      })().catch(error => { videos.delete(requested); throw error; });
      videos.set(requested, video);
    }
    return video;
  }
  return {
    name: 'local-slrr-assets',
    configureServer(server) {
      // The online page's copy of the engine mods (see publishedMods), served raw in development so a
      // game folder opened in the browser gets them the same way.
      server.middlewares.use('/mods', async (req, res, next) => {
        try {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          if (url.pathname === '/index.json') {
            const list = await Promise.all((await walkMods()).filter(m => modAllowed.has(path.extname(m.file).toLowerCase()))
              .map(async m => ({ path: m.path, size: (await stat(m.file)).size })));
            res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(list)); return;
          }
          const f = await safeModPath('mods' + decodeURIComponent(url.pathname));
          if (!modAllowed.has(path.extname(f).toLowerCase())) { next(); return; }
          res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Cache-Control', 'no-store'); res.end(await readFile(f));
        } catch { next(); }
      });
      server.middlewares.use('/api/game', async (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return; }
        const host = req.headers.host ?? '';
        let hostname = '';
        try { hostname = new URL(`http://${host}`).hostname.toLowerCase(); } catch { /* Reject invalid hosts below. */ }
        const localAddress = req.socket.localAddress?.replace(/^::ffff:/, '').toLowerCase();
        if (!['127.0.0.1', 'localhost', '[::1]', localAddress].includes(hostname)) { res.statusCode = 403; res.end(); return; }
        try {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          res.setHeader('Cache-Control', 'no-store');
          if (url.pathname === '/index') {
            // Walked on every page load (well under a second): files added while the server runs, such
            // as a new mod in mods/, show up after a reload. mods/ comes from the engine's own folder.
            const game = (await walk(gameRoot)).filter(f => !isModPath(relativeGamePath(f))).map(async f => {
              const relative = relativeGamePath(f);
              const readable = allowed.has(path.extname(f).toLowerCase()) || relative.toLowerCase().startsWith('save/') || relative.toLowerCase() === 'streetlegal_redline.exe';
              return { path: relative, size: readable ? (await stat(f)).size : 0 };
            });
            const mods = (await walkMods()).map(async m => ({ path: m.path, size: modAllowed.has(path.extname(m.file).toLowerCase()) ? (await stat(m.file)).size : 0 }));
            res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(await Promise.all([...game, ...mods])));
          } else if (url.pathname === '/video' || url.pathname === '/menu-video') {
            const hd = 'data/Fmv/background_motion_HD.avi';
            const sd = 'data/Fmv/background_motion.avi';
            const requested = url.pathname === '/menu-video'
              ? await stat(path.join(gameRoot, hd)).then(() => hd, () => sd)
              : url.searchParams.get('path') ?? '';
            const video = await browserVideo(requested);
            res.setHeader('Content-Type', 'video/webm'); res.setHeader('Content-Length', video.length); res.end(video);
          } else if (url.pathname === '/file' && isModPath(url.searchParams.get('path') ?? '')) {
            const f = await safeModPath(url.searchParams.get('path') ?? '');
            if (!modAllowed.has(path.extname(f).toLowerCase())) { res.statusCode = 403; res.end(`Unsupported mod file type: ${path.extname(f)}`); return; }
            if ((await stat(f)).size > 128 * 1024 * 1024) throw new Error('File exceeds 128 MiB browser import limit');
            res.setHeader('Content-Type', 'application/octet-stream'); res.end(await readFile(f));
          } else if (url.pathname === '/file') {
            const f = await safeGamePath(url.searchParams.get('path') ?? '');
            if (!allowed.has(path.extname(f).toLowerCase()) && !relativeGamePath(f).toLowerCase().startsWith('save/') && relativeGamePath(f).toLowerCase() !== 'streetlegal_redline.exe') {
              res.statusCode = 403; res.setHeader('Content-Type', 'text/plain; charset=utf-8');
              res.end(`Unsupported game asset type: ${path.extname(f)}`); return;
            }
            const info = await stat(f), audioType = audioTypes[path.extname(f).toLowerCase()];
            if (audioType) {
              const range = req.headers.range;
              let start = 0, end = info.size - 1;
              if (range) {
                const match = /^bytes=(\d+)-(\d*)$/.exec(range);
                if (!match || Number(match[1]) >= info.size) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${info.size}`); res.end(); return; }
                start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), end) : end;
                if (end < start) { res.statusCode = 416; res.end(); return; }
                res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
              }
              res.setHeader('Content-Type', audioType); res.setHeader('Accept-Ranges', 'bytes');
              res.setHeader('Content-Length', end - start + 1);
              createReadStream(f, { start, end }).pipe(res);
              return;
            }
            if (info.size > 128 * 1024 * 1024) throw new Error('File exceeds 128 MiB browser import limit');
            res.setHeader('Content-Type', 'application/octet-stream'); res.end(await readFile(f));
          } else { res.statusCode = 404; res.end(); }
        } catch (e) { res.statusCode = 400; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(String(e)); }
      });
    }
  };
}
/** The web build publishes the engine mods next to the page, with mods/index.json listing them:
 * the online page downloads them for a game folder opened in the browser (src/runtime/online-mods.ts). */
function publishedMods(): Plugin {
  return {
    name: 'slrr-published-mods',
    apply: 'build',
    async generateBundle() {
      const list: { path: string, size: number }[] = [];
      for (const m of await walkMods()) {
        if (!modAllowed.has(path.extname(m.file).toLowerCase())) continue;
        const source = await readFile(m.file);
        this.emitFile({ type: 'asset', fileName: m.path, source });
        list.push({ path: m.path, size: source.length });
      }
      this.emitFile({ type: 'asset', fileName: 'mods/index.json', source: JSON.stringify(list) });
    },
  };
}
export default defineConfig(({ mode }) => ({
  plugins: [gameAssets(), publishedMods()],
  // `vite build --mode touch` (npm run build:web:touch) or SLRR_TOUCH=1 turns the
  // experimental on-screen driving controls on by default
  // (src/render/touch-driving.ts); ?touch=1 / ?touch=0 override at runtime.
  define: { __SLRR_TOUCH__: JSON.stringify(mode === 'touch' || process.env.SLRR_TOUCH === '1') },
  resolve: { alias: [
    { find: /^slrr-jvm$/, replacement: path.resolve('packages/slrr-jvm/src/index.ts') },
    { find: /^slrr-jvm-compiler$/, replacement: path.resolve('src/runtime/jvm-compiler-browser.ts') },
  ] },
  // Imported only from the LOD worker; prebundle it so the first worker start does not reload the page.
  optimizeDeps: { include: ['meshoptimizer/simplifier'] },
  // index.html is the development playground; game.html is the player page
  // (16:9 viewport, diagnostics hidden) used by the standalone client.
  build: { rollupOptions: { input: { main: path.resolve('index.html'), game: path.resolve('game.html'), splash: path.resolve('splash.html') } } },
  server: { host: '0.0.0.0', port: 5173, strictPort: true },
}));
