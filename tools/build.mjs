// Builds the site into dist/ from site/pages, site/assets and the Compositions tree.
//
//   node tools/build.mjs          build dist/
//   node tools/build.mjs --check  compare tools/share-table.json with the live Sonic Pi editor's table
//
// Song pages get a Sonic Pi web editor link that loads the code. The encoder mirrors the editor's own:
// code is tokenised against a vocabulary, raw-deflated with a preset dictionary, then base64url-encoded
// behind a one-character format version.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const SITE = 'Turing Test Media';
const EDITOR = 'https://sonic-pi.net/code.html';
const FORMAT = '1';
const ORIGIN = (process.env.SITE_URL ?? '').replace(/\/+$/, '');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

const NAV = [
  ['home', '/', 'Home'],
  ['artists', '/artists/', 'Artists'],
  ['compositions', '/compositions/', 'Compositions'],
  ['about', '/about/', 'About'],
];
// Hand-written page bodies in site/pages, by file name: url, title (null for the home page) and nav key.
const PAGES = [
  ['index.html', '/', null, 'home'],
  ['about.html', '/about/', 'About', 'about'],
];

// ---------- share link encoder ----------

const table = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'share-table.json'), 'utf8'));
if (table.version !== FORMAT) throw new Error(`share-table.json is format ${table.version}, this encoder writes ${FORMAT}`);

const SHORT = 96, MID = 112, BYTE = 256;
const isWord = (ch) => /[A-Za-z0-9_]/.test(ch);
const utf8 = new TextEncoder();
const text = new TextDecoder();

const byFirst = new Map();
table.vocab.forEach((tok, idx) => {
  const list = byFirst.get(tok[0]) ?? [];
  list.push([tok, idx]);
  byFirst.set(tok[0], list);
});
for (const list of byFirst.values()) list.sort((a, b) => b[0].length - a[0].length);

// Newlines carry up to 15 levels of two-space indent; vocabulary tokens match only on word boundaries.
function pack(src) {
  const out = [];
  let u = 0;
  while (u < src.length) {
    if (src[u] === '\n') {
      let spaces = 0;
      while (src[u + 1 + spaces] === ' ' && spaces < 31) spaces++;
      if (spaces % 2 === 0 && spaces / 2 < 16) { out.push(224 + spaces / 2); u += 1 + spaces; continue; }
      out.push(10); u++; continue;
    }
    let found = -1, len = 0;
    for (const [tok, idx] of byFirst.get(src[u]) ?? []) {
      const before = isWord(tok[0]) && u > 0 && isWord(src[u - 1]);
      const after = isWord(tok[tok.length - 1]) && u + tok.length < src.length && isWord(src[u + tok.length]);
      if (src.startsWith(tok, u) && !before && !after) { found = idx; len = tok.length; break; }
    }
    if (found >= 0) {
      if (found < SHORT) out.push(128 + found);
      else if (found < MID) out.push(240 + found - SHORT);
      else if (found < MID + BYTE) out.push(1, found - MID);
      else out.push(2, (found - MID - BYTE) >> 8, (found - MID - BYTE) & 255);
      u += len;
      continue;
    }
    const ch = String.fromCodePoint(src.codePointAt(u));
    for (const b of utf8.encode(ch)) (b >= 128 || b < 9) ? out.push(3, b) : out.push(b);
    u += ch.length;
  }
  return Uint8Array.from(out);
}

function unpack(bytes) {
  let out = '', u = 0;
  const raw = [];
  const flush = () => { if (raw.length) { out += text.decode(Uint8Array.from(raw)); raw.length = 0; } };
  const tok = (i) => { const t = table.vocab[i]; if (t === undefined) throw new Error('token out of range'); flush(); out += t; };
  while (u < bytes.length) {
    const b = bytes[u];
    if (b >= 240) { tok(SHORT + b - 240); u++; }
    else if (b >= 224) { flush(); out += '\n' + '  '.repeat(b - 224); u++; }
    else if (b >= 128) { tok(b - 128); u++; }
    else if (b === 1) { tok(MID + bytes[u + 1]); u += 2; }
    else if (b === 2) { tok(MID + BYTE + (bytes[u + 1] << 8) + bytes[u + 2]); u += 3; }
    else if (b === 3) { raw.push(bytes[u + 1]); u += 2; }
    else { raw.push(b); u++; }
  }
  flush();
  return out;
}

const dictionary = Buffer.from(table.dictionary, 'base64');
export const encode = (src) => zlib.deflateRawSync(pack(src), { level: 9, dictionary });
export const decode = (bytes) => unpack(zlib.inflateRawSync(bytes, { dictionary }));
export const shareLink = (src) => `${EDITOR}#code=${FORMAT}${Buffer.from(encode(src)).toString('base64url')}`;

export function parseShareLink(url) {
  const m = /#code=([\w-]+)/.exec(url);
  if (!m) throw new Error('not a share link');
  if (m[1][0] !== FORMAT) throw new Error(`link format ${m[1][0]} is not ${FORMAT}`);
  return decode(Buffer.from(m[1].slice(1), 'base64url'));
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

async function check() {
  const page = await fetchText(EDITOR);
  const app = /<script[^>]+src="([^"]+)"/.exec(page)?.[1];
  if (!app) throw new Error('could not find the editor script in code.html');
  const bundle = await fetchText(new URL(app, EDITOR));
  const chunk = /\.\/chunks\/(share-table-[\w-]+\.js)/.exec(bundle)?.[1];
  if (!chunk) throw new Error('could not find the share table chunk in the editor bundle');
  const src = await fetchText(new URL(`chunks/${chunk}`, EDITOR));
  const body = src.slice(src.indexOf('var g=') + 6, src.lastIndexOf(';export'));
  const live = JSON.parse(body.replace(/([{,])\s*([A-Za-z_]\w*)\s*:/g, '$1"$2":'));
  const same = live.version === table.version && JSON.stringify(live.vocab) === JSON.stringify(table.vocab) && live.dictionary === table.dictionary;
  if (same) { console.log(`share-table.json matches the live editor (${chunk}, format ${live.version}).`); return; }
  console.error(`The live editor's table (${chunk}, format ${live.version}) differs from tools/share-table.json (format ${table.version}).`);
  console.error('Links made with the old table may stop loading. Replace share-table.json with the live table and rebuild.');
  process.exitCode = 1;
}

// ---------- content ----------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const slugify = (s) => s.toLowerCase().replace(/[']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const artistName = (slug) => slug.split(/[_-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
// A URL ends before any punctuation that closes the sentence around it.
export const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<]+?(?=[.,;:!?)]*(?:\s|$))/g, (url) => `<a href="${url}" rel="noopener">${url}</a>`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "1.) Halloween Theme(John Carpenter).rb" -> "Halloween Theme (John Carpenter)". */
export const cleanTitle = (name) => name.replace(/^\d+[.)\s]*(?=.*\.rb$)/i, '').replace(/\.rb$/i, '').replace(/_/g, ' ').replace(/(\S)\(/g, '$1 (').replace(/\s+/g, ' ').trim();
const leadingNumber = (name) => Number(/^(\d+)/.exec(name)?.[1] ?? NaN);

const readOptional = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '');
const listDirs = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : []);
const listFiles = (dir, test) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(test).sort() : []);
const readCode = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');

/** The leading block of comment lines in a file, as text, blank lines kept as paragraph breaks. */
export function headerNotes(code) {
  const lines = [];
  for (const line of code.split('\n')) {
    if (/^\s*#/.test(line)) lines.push(line.replace(/^\s*#+\s?/, '').trimEnd());
    else if (line.trim() === '') lines.push('');
    else break;
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n').replace(/^\n+/, '');
}

/** Blurb (the text under the first heading), Bandcamp link and cover image from a readme.md. */
export function readReadme(dir) {
  const md = readOptional(path.join(dir, 'readme.md')) || readOptional(path.join(dir, 'README.md'));
  if (!md) return {};
  const lines = md.split('\n');
  const start = lines.findIndex((l) => /^#\s/.test(l));
  const blurb = [];
  for (const l of lines.slice(start + 1)) {
    if (start < 0 || l.trim() === '' || /^[-#!\[*]/.test(l.trim())) { if (blurb.length) break; else continue; }
    blurb.push(l.trim());
  }
  return {
    blurb: blurb.join(' '),
    bandcamp: /\[[^\]]*\]\((https?:\/\/[^)\s]*bandcamp\.com[^)\s]*)\)/.exec(md)?.[1] ?? '',
    image: /!\[[^\]]*\]\(([^)\s]+)\)/.exec(md)?.[1] ?? '',
  };
}

/** A cover image: a file in the folder, else the readme's image. Local files are copied under the page's url. */
function findCover(dir, url, readme) {
  const local = listFiles(dir, (f) => IMAGE_EXT.has(path.extname(f).toLowerCase()))[0];
  if (local) return { src: `${url}cover${path.extname(local).toLowerCase()}`, file: path.join(dir, local) };
  if (!readme.image) return null;
  if (/^https?:\/\//.test(readme.image)) return { src: readme.image };
  const file = path.join(dir, readme.image);
  return fs.existsSync(file) ? { src: `${url}cover${path.extname(file).toLowerCase()}`, file } : null;
}

/** What an album and a single share: title, url, and the readme's blurb, Bandcamp link and cover. */
function loadWork(dir, name, url) {
  const readme = readReadme(dir);
  return { title: cleanTitle(name), url, dir, blurb: readme.blurb, bandcamp: readme.bandcamp, cover: findCover(dir, url, readme) };
}

/** A single: one .rb file, or several numbered buffers combined with the 0 buffer last. */
export function loadSingle(artist, name) {
  const dir = path.join(artist.dir, 'Singles', name);
  const files = listFiles(dir, (f) => f.endsWith('.rb'));
  if (files.length === 0) return null;
  const song = { ...loadWork(dir, name, `${artist.worksUrl}singles/${slugify(name)}/`), parts: null };
  if (files.length === 1 || files.some((f) => Number.isNaN(leadingNumber(f)))) {
    const file = files.find((f) => cleanTitle(f) === cleanTitle(`${name}.rb`)) || files[0];
    song.code = readCode(path.join(dir, file));
    song.notes = headerNotes(song.code);
    song.file = file;
  } else {
    const ordered = files.slice().sort((a, b) => leadingNumber(a) - leadingNumber(b));
    const main = ordered.filter((f) => leadingNumber(f) === 0);
    song.parts = [...ordered.filter((f) => leadingNumber(f) !== 0), ...main];
    song.code = song.parts.map((f) => `# ---- ${f} ----\n${readCode(path.join(dir, f))}`).join('\n\n');
    song.notes = '';
  }
  return song;
}

function loadAlbum(artist, name) {
  const dir = path.join(artist.dir, 'Albums', name);
  const codeDir = fs.existsSync(path.join(dir, 'Code')) ? path.join(dir, 'Code') : dir;
  const album = loadWork(dir, name, `${artist.worksUrl}albums/${slugify(name)}/`);
  const { url } = album;
  const files = listFiles(codeDir, (f) => f.endsWith('.rb')).sort((a, b) => leadingNumber(a) - leadingNumber(b) || a.localeCompare(b));
  album.tracks = files.map((file, i) => {
    const code = readCode(path.join(codeDir, file));
    return { title: cleanTitle(file), number: i + 1, url: `${url}${slugify(cleanTitle(file))}/`, code, notes: headerNotes(code), file, album, parts: null, cover: album.cover, blurb: '', bandcamp: '' };
  });
  return album;
}

function loadArtists() {
  return listDirs(path.join(root, 'Compositions')).map((name) => {
    const slug = slugify(name);
    const artist = { slug, name: artistName(name), url: `/artists/${slug}/`, worksUrl: `/compositions/${slug}/`, dir: path.join(root, 'Compositions', name) };
    artist.about = readOptional(path.join(artist.dir, 'about.html'));
    artist.albums = listDirs(path.join(artist.dir, 'Albums')).map((a) => loadAlbum(artist, a)).filter((a) => a.tracks.length);
    artist.singles = listDirs(path.join(artist.dir, 'Singles')).map((s) => loadSingle(artist, s)).filter(Boolean);
    artist.songCount = artist.singles.length + artist.albums.reduce((n, a) => n + a.tracks.length, 0);
    return artist;
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- pages ----------

const MARK = fs.readFileSync(path.join(root, 'site', 'assets', 'favicon.svg'), 'utf8').trim();
const PEEK_LINES = 40;
const SAMPLE_LINES = 14;
/** The home page's cover grid: album and song page urls, in display order. */
const FEATURED = [
  '/compositions/ronovo-ronove/singles/cruel-angels-thesis/',
  '/compositions/ronovo-ronove/singles/composition-1960-no7/',
  '/compositions/ronovo-ronove/albums/undercover-vol-1/halloween-theme-john-carpenter/',
  '/compositions/ronovo-ronove/albums/undercover-vol-1/von-zankyou-no-terror/',
];

function layout({ title, description, nav, body, image, wide = false }) {
  const pageTitle = title ? `${title} · ${SITE}` : SITE;
  const brand = `<a class="brand" href="/">${MARK}<span>${SITE}</span></a>`;
  const imageUrl = image && (/^https?:\/\//.test(image) ? image : ORIGIN && ORIGIN + image);
  const og = [['og:title', pageTitle], ['og:description', description], ['og:type', 'website'], ['og:image', imageUrl]]
    .filter(([, content]) => content)
    .map(([property, content]) => `  <meta property="${property}" content="${esc(content)}">\n`).join('');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark light">
  <title>${esc(pageTitle)}</title>
${description ? `  <meta name="description" content="${esc(description)}">\n` : ''}${og}  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/style.css">
  <script src="/site.js" defer></script>
</head>
<body>
  <header>
    ${brand}
    <nav aria-label="Main">
${NAV.map(([key, url, label]) => `      <a href="${url}"${key === nav ? ' aria-current="page"' : ''}>${label}</a>`).join('\n')}
      <a href="/compositions/" data-random>Random piece</a>
    </nav>
  </header>
  <main${wide ? ' class="wide"' : ''}>
${body.trim()}
  </main>
  <footer>
    ${brand}
    <nav aria-label="Footer">${NAV.filter(([key]) => key !== 'home').map(([, url, label]) => `<a href="${url}">${label}</a>`).join('')}</nav>
  </footer>
</body>
</html>
`;
}

/** The code's silhouette: one bar per line, as tall as the line is long. */
function waveform(code) {
  const lines = code.split('\n');
  const bars = lines.map((l, i) => { const h = Math.round(Math.min(l.trim().length, 60) * 3) / 10; return h ? `M${i + 0.5} ${(20 - h).toFixed(1)}v${(2 * h).toFixed(1)}` : ''; }).join('');
  return `<svg class="wave" viewBox="0 0 ${lines.length} 40" preserveAspectRatio="none" aria-hidden="true"><path d="${bars}" vector-effect="non-scaling-stroke"/></svg>`;
}

const TOKEN = /(#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(:[A-Za-z_]\w*[?!]?)|(\b\d+(?:\.\d+)?\b)|(\b(?:def|define|do|end|if|elsif|else|unless|while|until|loop|live_loop|in_thread|with_fx|with_synth|use_synth|use_bpm|use_random_seed|play|play_pattern_timed|play_chord|sleep|sample|sync|cue|tick|look|ring|chord|scale|rrand|rrand_i|choose|one_in|return|true|false|nil|and|or|not|then|times|each|stop|puts|print|at|spread|knit|range|density)\b)/g;
const TOKEN_CLASS = ['c', 's', 'y', 'n', 'k'];

/** Code as HTML, one span per line, with comments, strings, symbols, numbers and keywords marked. */
function highlight(code) {
  return code.split('\n').map((line) => {
    if (/^# ---- .* ----$/.test(line)) return `<span class="line sep">${esc(line)}</span>`;
    let out = '', last = 0;
    for (const m of line.matchAll(TOKEN)) {
      out += esc(line.slice(last, m.index));
      out += `<span class="${TOKEN_CLASS[m.slice(1).findIndex((g) => g !== undefined)]}">${esc(m[0])}</span>`;
      last = m.index + m[0].length;
    }
    return `<span class="line">${out}${esc(line.slice(last))}</span>`;
  }).join('\n');
}

const paragraphs = (notes) => notes.split(/\n\n+/).map((p) => `    <p>${linkify(p).replace(/\n/g, '<br>')}</p>`).join('\n');
const workCode = (item) => item.code ?? item.tracks?.[0]?.code ?? '';
/** Cover image, or the work's waveform where there is none. */
const art = (item) => (item.cover ? `<img class="art" src="${esc(item.cover.src)}" alt="${esc(item.title)} cover">` : `<div class="art art-wave" aria-hidden="true">${waveform(workCode(item))}</div>`);
const works = (artist) => [...artist.albums, ...artist.singles];
const artistArt = (artist) => { const w = works(artist).find((x) => x.cover) ?? works(artist)[0]; return w ? art(w) : `<div class="art art-mark" aria-hidden="true">${MARK}</div>`; };
const workSub = (item, prefix = '') => prefix + (item.tracks ? `Album · ${plural(item.tracks.length, 'track')}` : item.album ? esc(item.album.title) : 'Single');
const thumbItem = (href, image, title, sub) => `      <li>${image}<div><a href="${href}">${esc(title)}</a>${sub ? `<p>${sub}</p>` : ''}</div></li>`;
const card = (item, sub) => `      <li><a href="${item.url}">${art(item)}<strong>${esc(item.title)}</strong><span>${sub}</span></a></li>`;
const coverGrid = (items) => `    <ul class="covers">\n${items.join('\n')}\n    </ul>`;
const tracklist = (album) => `    <ol class="tracklist">\n${album.tracks.map((t) => `      <li><a href="${t.url}">${esc(t.title)}</a></li>`).join('\n')}\n    </ol>`;
const emptyOr = (items, html) => (items.length ? html : `    <p class="empty">Nothing here yet.</p>`);
const head = (image, inner) => `    <div class="head">\n      ${image}\n      <div>\n${inner}\n      </div>\n    </div>`;

/** The home page's code panel: the start of a piece, past its header comments, with a link that runs it. */
function samplePanel(song, artist) {
  const lines = song.code.split('\n');
  const first = lines.findIndex((l) => l.trim() !== '' && !/^\s*#/.test(l));
  const shown = lines.slice(Math.max(first, 0), Math.max(first, 0) + SAMPLE_LINES);
  return `    <figure class="sample">
      <figcaption><a href="${song.url}">${esc(song.title)}</a><span>${esc(artist.name)} · Sonic Pi</span></figcaption>
<pre>${highlight(shown.join('\n'))}</pre>
      <div class="sample-actions">
        <a class="button" href="${shareLink(song.code)}" target="_blank" rel="noopener">Run it in Sonic Pi</a>
        <a class="button secondary" href="${song.url}">Read all ${lines.length} lines</a>
      </div>
    </figure>`;
}

function songPage(song, artist) {
  const link = shareLink(song.code);
  if (parseShareLink(link) !== song.code) throw new Error(`${song.title}: the share link does not decode back to the code`);
  const album = song.album;
  const prev = album && album.tracks[song.number - 2];
  const next = album && album.tracks[song.number];
  const kicker = album
    ? `<a href="${artist.url}">${esc(artist.name)}</a> · Track ${song.number} of <a href="${album.url}">${esc(album.title)}</a> · Sonic Pi`
    : `<a href="${artist.url}">${esc(artist.name)}</a> · Single · Sonic Pi`;
  const combined = song.parts ? `    <p class="meta">Written as ${song.parts.length} buffers. They are combined here, with the main buffer last, so one Run plays the whole song.</p>\n` : '';
  const lines = song.code.split('\n').length;
  const peek = lines > PEEK_LINES + 20;
  return layout({
    title: song.title,
    description: `${song.title} by ${artist.name}, live coded in Sonic Pi.`,
    nav: 'compositions',
    image: song.cover?.src,
    wide: true,
    body: `
${head(art(song), `        <p class="kicker">${kicker}</p>
        <h1>${esc(song.title)}</h1>
        ${waveform(song.code)}
${song.blurb ? `        <p class="lede">${esc(song.blurb)}</p>\n` : ''}${song.notes ? paragraphs(song.notes) + '\n' : ''}${song.bandcamp ? `        <p><a href="${esc(song.bandcamp)}" rel="noopener">Get it on Bandcamp</a></p>` : ''}`)}
    <div class="actions">
      <a class="button" href="${link}" target="_blank" rel="noopener">Run it in Sonic Pi</a>
      <button class="button secondary" type="button" id="copy">Copy code</button>
      <span class="meta">Opens the Sonic Pi web editor in a new tab with the code loaded. Press Run there to hear it.</span>
    </div>
${combined}    <div class="codewrap${peek ? ' peek' : ''}">
<pre id="code">${highlight(song.code)}</pre>
${peek ? `      <button class="button secondary" type="button" id="more">Show all ${lines} lines</button>\n` : ''}    </div>

${album ? `    <p class="pager">${prev ? `<a href="${prev.url}">Previous: ${esc(prev.title)}</a>` : ''}${prev && next ? ' · ' : ''}${next ? `<a href="${next.url}">Next: ${esc(next.title)}</a>` : ''}</p>\n    <p><a href="${album.url}">Back to ${esc(album.title)}</a></p>` : `    <p><a href="/compositions/">All compositions</a></p>`}`,
  });
}

function albumPage(album, artist) {
  return layout({
    title: album.title,
    description: `${album.title} by ${artist.name}: ${plural(album.tracks.length, 'track')}, each with its Sonic Pi code.`,
    nav: 'compositions',
    image: album.cover?.src,
    body: `
${head(art(album), `        <p class="kicker"><a href="${artist.url}">${esc(artist.name)}</a> · Album · ${plural(album.tracks.length, 'track')}</p>
        <h1>${esc(album.title)}</h1>
${album.blurb ? `        <p class="lede">${esc(album.blurb)}</p>\n` : ''}${album.bandcamp ? `        <p><a href="${esc(album.bandcamp)}" rel="noopener">Get the album on Bandcamp</a></p>` : ''}`)}
    <h2>Tracks</h2>
${tracklist(album)}`,
  });
}

function artistPage(artist) {
  const albums = artist.albums.map((a) => card(a, workSub(a)));
  const singles = artist.singles.map((s) => card(s, workSub(s)));
  return layout({
    title: artist.name,
    description: `${artist.name} on ${SITE}.`,
    nav: 'artists',
    body: `
    <h1>${esc(artist.name)}</h1>
${artist.about ? artist.about.split('\n').map((l) => `    ${l}`).join('\n') + '\n' : ''}
    <h2>Albums</h2>
${emptyOr(albums, coverGrid(albums))}

    <h2>Singles</h2>
${emptyOr(singles, coverGrid(singles))}`,
  });
}

function artistsPage(artists) {
  const items = artists.map((a) => thumbItem(a.url, artistArt(a), a.name, `${plural(a.albums.length, 'album')} · ${plural(a.singles.length, 'single')}`));
  return layout({
    title: 'Artists',
    description: `The artists on ${SITE}.`,
    nav: 'artists',
    body: `
    <h1>Artists</h1>
    <p class="lede">Everyone publishing live coded music here.</p>
${emptyOr(items, `    <ul class="index thumbs">\n${items.join('\n')}\n    </ul>`)}`,
  });
}

function compositionsPage(artists) {
  const sections = artists.map((a) => `
    <section class="artist-block">
    <h2 class="artist"><a href="${a.url}">${esc(a.name)}</a></h2>
    <div class="works">
${a.albums.map((album) => `    <div class="album-row">\n      ${art(album)}\n      <div>\n      <h3><a href="${album.url}">${esc(album.title)}</a></h3>\n${tracklist(album)}\n      </div>\n    </div>`).join('\n')}
${a.singles.length ? `    <h3>Singles</h3>\n    <ul class="index thumbs">\n${a.singles.map((s) => thumbItem(s.url, art(s), s.title, '')).join('\n')}\n    </ul>\n` : ''}    </div>
    </section>`);
  return layout({
    title: 'Compositions',
    description: `Every composition on ${SITE}, with its code.`,
    nav: 'compositions',
    body: `
    <h1>Compositions</h1>
    <p class="lede">Every song has its code on the page. Read it, copy it, or run it yourself in Sonic Pi.</p>
${artists.some((a) => a.songCount) ? sections.join('\n') : '    <p class="empty">Nothing here yet.</p>'}`,
  });
}

function write(url, html) {
  const file = path.join(dist, url, 'index.html');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

function copyCover(item) {
  if (item.cover?.file) {
    fs.mkdirSync(path.join(dist, item.url), { recursive: true });
    fs.copyFileSync(item.cover.file, path.join(dist, item.cover.src));
  }
}

function assertUniqueUrls(items) {
  const seen = new Map();
  for (const item of items) {
    const name = item.title ?? item.name;
    if (seen.has(item.url)) throw new Error(`"${seen.get(item.url)}" and "${name}" both build to ${item.url}; rename one of them`);
    seen.set(item.url, name);
  }
}

function build() {
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  fs.cpSync(path.join(root, 'site', 'assets'), dist, { recursive: true });

  const artists = loadArtists();
  const songs = artists.flatMap((artist) => [...artist.albums.flatMap((al) => al.tracks), ...artist.singles].map((song) => ({ song, artist })));
  assertUniqueUrls([...artists, ...artists.flatMap((a) => a.albums), ...songs.map((s) => s.song)]);
  fs.writeFileSync(path.join(dist, 'pieces.json'), JSON.stringify(songs.map((s) => s.song.url)));

  const lineCount = (s) => s.song.code.split('\n').length;
  const byLength = songs.slice().sort((a, b) => lineCount(a) - lineCount(b));
  const shortest = byLength[0];
  const longest = byLength[byLength.length - 1];
  const albums = artists.reduce((n, a) => n + a.albums.length, 0);
  const summary = [plural(artists.length, 'artist'), plural(albums, 'album'), plural(songs.length, 'composition')];
  const byUrl = new Map([
    ...artists.flatMap((artist) => artist.albums.map((album) => [album.url, { item: album, artist }])),
    ...songs.map(({ song, artist }) => [song.url, { item: song, artist }]),
  ]);
  const featured = FEATURED.map((url) => {
    const found = byUrl.get(url);
    if (!found) throw new Error(`FEATURED lists ${url}, but no album or song builds to that url`);
    return card(found.item, workSub(found.item, `${esc(found.artist.name)} · `));
  });
  // Each <key></key> in a hand-written page is replaced with the matching entry.
  const fills = {
    featured: coverGrid(featured),
    'hero-wave': longest ? waveform(longest.song.code) : '',
    stats: `<p class="stats">${summary.join(' · ')}</p>`,
    sample: shortest ? samplePanel(shortest.song, shortest.artist) : '',
  };

  for (const [file, url, title, nav] of PAGES) {
    const body = fs.readFileSync(path.join(root, 'site', 'pages', file), 'utf8').replace(/<([a-z-]+)><\/\1>/g, (tag, key) => fills[key] ?? tag);
    write(url, layout({ title, description: /<meta-description>([\s\S]*?)<\/meta-description>/.exec(body)?.[1].trim(), nav, body: body.replace(/<meta-description>[\s\S]*?<\/meta-description>\s*/, '') }));
  }

  write('/artists/', artistsPage(artists));
  write('/compositions/', compositionsPage(artists));
  for (const artist of artists) {
    write(artist.url, artistPage(artist));
    for (const album of artist.albums) {
      copyCover(album);
      write(album.url, albumPage(album, artist));
      for (const track of album.tracks) write(track.url, songPage(track, artist));
    }
    for (const single of artist.singles) {
      copyCover(single);
      write(single.url, songPage(single, artist));
    }
  }
  console.log(`Built ${summary.join(', ')} into dist/`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--check') await check();
  else build();
}
