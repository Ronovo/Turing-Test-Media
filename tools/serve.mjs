// Serves dist/ on port 80. This is the web server inside the Docker image.
//
//   node tools/serve.mjs
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';

const PORT = 80;
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
const GZIPPED = new Set(['.html', '.css', '.js', '.json', '.svg']);
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
};

// Returns the file a URL points at, or throws when there is none.
function resolveFile(dir, url) {
  const file = path.join(dir, decodeURIComponent(new URL(url, 'http://localhost').pathname));
  // An encoded slash (%2f) survives URL parsing, so a ../ can still reach this point.
  if (!(file + path.sep).startsWith(dir + path.sep)) throw new Error('outside the served folder');
  const target = fs.statSync(file).isDirectory() ? path.join(file, 'index.html') : file;
  if (!fs.statSync(target).isFile()) throw new Error('not a file');
  return target;
}

export function createServer(dir) {
  dir = path.resolve(dir);
  return http.createServer((req, res) => {
    for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET, HEAD' }).end();

    let file;
    try {
      file = resolveFile(dir, req.url);
    } catch {
      return res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    }

    const ext = path.extname(file).toLowerCase();
    const gzip = GZIPPED.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
    if (GZIPPED.has(ext)) res.setHeader('Vary', 'Accept-Encoding');
    if (gzip) res.setHeader('Content-Encoding', 'gzip');
    if (req.method === 'HEAD') return res.end();

    const steps = gzip ? [fs.createReadStream(file), zlib.createGzip(), res] : [fs.createReadStream(file), res];
    pipeline(...steps, () => {});
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Node runs as process 1 in the container, which ignores these signals unless they are handled,
  // so without this `docker stop` waits 10 seconds and then kills it.
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
  createServer(dist).listen(PORT, () => console.log(`Serving dist/ on port ${PORT}`));
}
