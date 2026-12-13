import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shareLink, parseShareLink, cleanTitle, slugify, linkify, headerNotes, readReadme, loadSingle } from './build.mjs';

function fixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

const roundTrip = (src) => parseShareLink(shareLink(src));

test('a share link opens the Sonic Pi editor and decodes back to the code', () => {
  const src = 'live_loop :beat do\n  sample :bd_haus, amp: 0.5\n  sleep 0.5\nend';
  assert.match(shareLink(src), /^https:\/\/sonic-pi\.net\/code\.html#code=1[\w-]+$/);
  assert.equal(roundTrip(src), src);
});

test('share links keep indentation the encoder has no short form for', () => {
  for (const src of ['a\n   three spaces', 'a\n\ttab', `a\n${' '.repeat(40)}deep`, 'a\n\n\n  b\n', '\n']) assert.equal(roundTrip(src), src);
});

test('share links keep words that only contain a vocabulary token', () => {
  for (const src of ['sleeping', 'my_sleep 1', 'replay :c4', 'sleep2', 'endless = play']) assert.equal(roundTrip(src), src);
});

test('share links keep text outside ASCII and control characters', () => {
  for (const src of ['# café 残響 🎹', 'puts "\u0001\u0002\u0003\u0008"', '']) assert.equal(roundTrip(src), src);
});

test('parseShareLink rejects what is not a link in this format', () => {
  assert.throws(() => parseShareLink('https://sonic-pi.net/code.html'), /not a share link/);
  assert.throws(() => parseShareLink('https://sonic-pi.net/code.html#code=2abc'), /format 2/);
});

test('cleanTitle turns a track file name into a title', () => {
  assert.equal(cleanTitle('1.) Halloween Theme(John Carpenter).rb'), 'Halloween Theme (John Carpenter)');
  assert.equal(cleanTitle('0 Song File(Run Others First).rb'), 'Song File (Run Others First)');
  assert.equal(cleanTitle('Composition_1960_No7'), 'Composition 1960 No7');
  assert.equal(cleanTitle('12.)  Spaced   Out.RB'), 'Spaced Out');
});

test('a title that starts with a number keeps it', () => {
  assert.equal(cleanTitle('99 Luftballons'), '99 Luftballons');
});

test('slugify makes a url segment', () => {
  assert.equal(slugify("Cruel Angel's Thesis"), 'cruel-angels-thesis');
  assert.equal(slugify('ronovo_ronove'), 'ronovo-ronove');
  assert.equal(slugify(' Promise(Reprise) (Silent Hill 2) '), 'promise-reprise-silent-hill-2');
});

test('linkify escapes the text and links the URLs in it', () => {
  assert.equal(linkify('a <b> & "c"'), 'a &lt;b&gt; &amp; &quot;c&quot;');
  assert.equal(linkify('see https://example.com/a_b for more'), 'see <a href="https://example.com/a_b" rel="noopener">https://example.com/a_b</a> for more');
});

test('linkify leaves the punctuation after a URL out of the link', () => {
  const link = '<a href="https://example.com/a.html" rel="noopener">https://example.com/a.html</a>';
  assert.equal(linkify('Read https://example.com/a.html.'), `Read ${link}.`);
  assert.equal(linkify('(at https://example.com/a.html), then'), `(at ${link}), then`);
  assert.equal(linkify('https://example.com/a.html\nnext line'), `${link}\nnext line`);
});

test('headerNotes is the leading comment block, with blank lines kept between paragraphs', () => {
  assert.equal(headerNotes('#Title\n# By someone\n\n#More info\n\nplay 60\n# not a header'), 'Title\nBy someone\n\nMore info');
  assert.equal(headerNotes('play 60\n# later comment'), '');
});

test('headerNotes finds a header that follows blank lines', () => {
  assert.equal(headerNotes('\n\n# after blank lines\nplay 60'), 'after blank lines');
});

test('readReadme takes the blurb, Bandcamp link and cover from a readme', (t) => {
  const dir = fixture(t, {
    'readme.md': '![Cover](cover.jpg)\n\n# Artist - Album\nFirst line.\nSecond line.\n\n- a bullet\n\n[Get it](https://someone.bandcamp.com/album/x)\n\n# Tracklist\n1. One\n',
  });
  assert.deepEqual(readReadme(dir), { blurb: 'First line. Second line.', bandcamp: 'https://someone.bandcamp.com/album/x', image: 'cover.jpg' });
});

test('readReadme copes with a missing readme and one with no heading', (t) => {
  assert.deepEqual(readReadme(fixture(t, {})), {});
  assert.deepEqual(readReadme(fixture(t, { 'readme.md': 'Just some text.\n' })), { blurb: '', bandcamp: '', image: '' });
});

test('a single with numbered buffers combines them in number order, with buffer 0 last', (t) => {
  const dir = fixture(t, {
    'Singles/My Song/0 main.rb': 'run_all',
    'Singles/My Song/1 common.rb': 'define :a do\nend',
    'Singles/My Song/2 verse.rb': 'define :b do\nend',
    'Singles/My Song/10 outro.rb': 'define :c do\nend',
  });
  const song = loadSingle({ dir, worksUrl: '/compositions/someone/' }, 'My Song');
  assert.deepEqual(song.parts, ['1 common.rb', '2 verse.rb', '10 outro.rb', '0 main.rb']);
  assert.equal(song.code, '# ---- 1 common.rb ----\ndefine :a do\nend\n\n# ---- 2 verse.rb ----\ndefine :b do\nend\n\n# ---- 10 outro.rb ----\ndefine :c do\nend\n\n# ---- 0 main.rb ----\nrun_all');
  assert.equal(song.url, '/compositions/someone/singles/my-song/');
  assert.equal(roundTrip(song.code), song.code);
});

test('a single with one file is that file, with its header as notes', (t) => {
  const dir = fixture(t, { 'Singles/Quiet_Piece/Quiet_Piece.rb': '# Held for a long time\r\n\r\nplay :b3\r\n\r\n' });
  const song = loadSingle({ dir, worksUrl: '/compositions/someone/' }, 'Quiet_Piece');
  assert.equal(song.title, 'Quiet Piece');
  assert.equal(song.parts, null);
  assert.equal(song.code, '# Held for a long time\n\nplay :b3');
  assert.equal(song.notes, 'Held for a long time');
});

test('a single whose name starts with a number keeps it and uses the file named like its folder', (t) => {
  const dir = fixture(t, { 'Singles/99 Luftballons/99 Luftballons.rb': 'play 60', 'Singles/99 Luftballons/(alt) take.rb': 'play 72' });
  const song = loadSingle({ dir, worksUrl: '/compositions/someone/' }, '99 Luftballons');
  assert.equal(song.title, '99 Luftballons');
  assert.equal(song.file, '99 Luftballons.rb');
  assert.equal(song.code, 'play 60');
});

test('a single folder with no code is skipped', (t) => {
  const dir = fixture(t, { 'Singles/Empty/readme.md': '# Nothing yet\n' });
  assert.equal(loadSingle({ dir, worksUrl: '/compositions/someone/' }, 'Empty'), null);
});
