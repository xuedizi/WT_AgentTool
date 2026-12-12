import { readFile, realpath, stat } from 'node:fs/promises';
import { publicAsset, readPublishedModels, sourceFiles, v2Files } from './public-assets.mjs';
import { resolve, extname } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const types = {
  '.mp3': 'audio/mpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.txt': 'text/plain; charset=utf-8'
};
const allow = (p, cacheable) =>
  p === '/index.html' ||
  (p.startsWith('/v2/') && v2Files.includes(p.slice(4))) ||
  (p.startsWith('/src/') && sourceFiles.includes(p.slice(5))) ||
  p === '/favicon.svg' ||
  cacheable;
export async function handleRequest(req, res) {
  try {
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405);
      res.end();
      return;
    }
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const entries = { '/': '/index.html', '/v2': '/index.html', '/v2/': '/index.html', '/v2/index.html': '/index.html' };
    const file = entries[path] ?? path;
    const models = file.startsWith('/assets/') && file.endsWith('.glb') ? await readPublishedModels(root) : undefined;
    const cacheable = publicAsset(file, models);
    if (!allow(file, cacheable)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const resolved = await realpath(resolve(root, `.${file}`));
    if (!resolved.startsWith(root + '/')) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const cacheHeaders = { 'Cache-Control': 'no-store' };
    let range;
    if (cacheable) {
      const info = await stat(resolved);
      cacheHeaders.ETag = '"' + info.size.toString(16) + '-' + Math.trunc(info.mtimeMs).toString(16) + '"';
      cacheHeaders['Cache-Control'] = 'public, max-age=0, must-revalidate';
      if (req.headers?.['if-none-match'] === cacheHeaders.ETag) {
        res.writeHead(304, cacheHeaders);
        res.end();
        return;
      }
      cacheHeaders['Content-Length'] = info.size;
      if (extname(file) === '.mp3') {
        cacheHeaders['Accept-Ranges'] = 'bytes';
        const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers?.range || '');
        if (match && (match[1] || match[2])) {
          const start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
          const end = match[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
          if (start > end) {
            res.writeHead(416, { 'Content-Range': 'bytes */' + info.size });
            res.end();
            return;
          }
          range = { start, end };
          cacheHeaders['Content-Length'] = end - start + 1;
          cacheHeaders['Content-Range'] = 'bytes ' + start + '-' + end + '/' + info.size;
        }
      }
    }
    const data = req.method === 'HEAD' ? undefined : await readFile(resolved);
    res.writeHead(range ? 206 : 200, {
      'Content-Type': types[extname(file)] || 'application/octet-stream',
      ...cacheHeaders,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(self)'
    });
    res.end(range && data ? data.subarray(range.start, range.end + 1) : data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}
