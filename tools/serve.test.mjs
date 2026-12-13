import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createServer } from './serve.mjs';

// Starts a server on a folder holding `files`, with a `secret.txt` beside that folder, outside it.
async function site(t, files) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ttm-serve-'));
  const dir = path.join(parent, 'dist');
  fs.writeFileSync(path.join(parent, 'secret.txt'), 'secret');
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  const server = createServer(dir);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    fs.rmSync(parent, { recursive: true, force: true });
  });
  return `http://127.0.0.1:${server.address().port}`;
}

// fetch() tidies ../ out of a URL before sending it, so this sends the path exactly as written.
function rawGet(origin, rawPath) {
  return new Promise((resolve, reject) => {
    http.get(origin + rawPath, { path: rawPath }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

const PAGES = { 'index.html': '<h1>home</h1>', 'about/index.html': '<h1>about</h1>', 'style.css': 'body{}', 'cover.jpg': 'jpg' };

test('a folder URL serves its index.html, with or without the trailing slash', async (t) => {
  const origin = await site(t, PAGES);
  for (const [url, body] of [['/', '<h1>home</h1>'], ['/about/', '<h1>about</h1>'], ['/about', '<h1>about</h1>']]) {
    const res = await fetch(origin + url);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8', url);
    assert.equal(await res.text(), body, url);
  }
});

test('files are served with the content type for their extension', async (t) => {
  const origin = await site(t, PAGES);
  assert.equal((await fetch(`${origin}/style.css`)).headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal((await fetch(`${origin}/cover.jpg`)).headers.get('content-type'), 'image/jpeg');
});

test('a missing file or folder is a 404', async (t) => {
  const origin = await site(t, { 'index.html': 'home', 'empty/readme.txt': 'no index here' });
  for (const url of ['/nope.html', '/nope/', '/empty/', '/index.html/extra', '/%zz']) {
    assert.equal((await fetch(origin + url)).status, 404, url);
  }
});

test('a path cannot climb out of the served folder', async (t) => {
  const origin = await site(t, PAGES);
  for (const rawPath of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e%2fsecret.txt', '/..%5csecret.txt', '/about/..%2f..%2fsecret.txt']) {
    const res = await rawGet(origin, rawPath);
    assert.equal(res.status, 404, rawPath);
    assert.doesNotMatch(res.body, /secret/, rawPath);
  }
});

test('every response carries the security headers, including a 404', async (t) => {
  const origin = await site(t, PAGES);
  for (const url of ['/', '/nope.html']) {
    const { headers } = await fetch(origin + url);
    assert.equal(headers.get('x-content-type-options'), 'nosniff', url);
    assert.equal(headers.get('referrer-policy'), 'strict-origin-when-cross-origin', url);
    assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN', url);
    assert.match(headers.get('content-security-policy'), /^default-src 'self'; script-src 'self';/, url);
  }
});

test('text is gzipped only for a client that accepts gzip, and images never are', async (t) => {
  const origin = await site(t, PAGES);
  const get = (url, accept) => fetch(origin + url, { headers: { 'Accept-Encoding': accept } });
  const zipped = await get('/style.css', 'gzip');
  assert.equal(zipped.headers.get('content-encoding'), 'gzip');
  assert.equal(await zipped.text(), 'body{}');
  assert.equal((await get('/style.css', 'identity')).headers.get('content-encoding'), null);
  assert.equal((await get('/cover.jpg', 'gzip')).headers.get('content-encoding'), null);
});

test('only GET and HEAD are allowed, and HEAD sends no body', async (t) => {
  const origin = await site(t, PAGES);
  assert.equal((await fetch(origin, { method: 'POST' })).status, 405);
  const head = await fetch(origin, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});
