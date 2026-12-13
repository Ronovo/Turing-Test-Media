# Turing Test Media

A static site for live coded music. Every composition is a Sonic Pi file in this repo; the build
turns each one into a page with its code and a link that loads it in the Sonic Pi web editor.

## Layout

| Path | What |
|---|---|
| `Compositions/<artist>/` | One folder per artist. The folder name is the artist's name (`ronovo_ronove` shows as Ronovo Ronove). |
| `Compositions/<artist>/about.html` | Optional. HTML shown at the top of the artist's page. |
| `Compositions/<artist>/Albums/<Album>/Code/<n>.) <Title>.rb` | An album. Track order comes from the number at the start of each file name. |
| `Compositions/<artist>/Singles/<Song>/` | A single: one `.rb` file, or several numbered buffers (see below). |
| `readme.md` beside an album or single | Its blurb (the text under the first heading), a Bandcamp link, and a cover image if no image file is in the folder. |
| An image file beside an album or single | The cover. |
| `site/pages/` | Hand-written page bodies: home and about. The build fills in the placeholders listed below. |
| `site/assets/` | Stylesheet, script and favicon, copied as-is. |
| `tools/build.mjs` | Builds `dist/`. Also holds the share link encoder. |
| `tools/build.test.mjs` | Tests for the build. |
| `tools/serve.mjs` | The web server inside the Docker image. Serves `dist/` on port 80. |
| `tools/serve.test.mjs` | Tests for the server. |
| `tools/share-table.json` | The Sonic Pi editor's vocabulary table, used to make share links. |
| `project-page/` | The project's page for ronovo.github.io. Not part of the site build. |

Placeholders in `site/pages/`:

| Placeholder | Replaced with |
|---|---|
| `<featured></featured>` | The cover grid of the albums and songs listed in `FEATURED` in `tools/build.mjs`. |
| `<hero-wave></hero-wave>` | The waveform of the longest composition. |
| `<stats></stats>` | The artist, album and composition counts. |
| `<sample></sample>` | The code of the shortest composition, with a link that runs it. |

Titles come from file and folder names: `1.) Halloween Theme(John Carpenter).rb` shows as
"Halloween Theme (John Carpenter)". The leading comment block of a file is shown on its page as notes.

## Waveforms

The waveforms are drawn from the code, not from audio. `waveform()` in `tools/build.mjs` draws one
bar per line of a composition's code, as tall as the line is long, up to 60 characters. A blank line
leaves a gap. The waveform appears under the title on every song page, in place of the cover for a
work that has none (an album uses its first track's code), and behind the home page hero.

## Run it locally

```sh
docker compose up -d --build
```

Then open http://127.0.0.1:4490/. The image build runs `node tools/build.mjs`, so after changing
anything, run the same command again. To build the pages without Docker, run `node tools/build.mjs`
and look in `dist/`.

Set `SITE_URL` to the site's public address to give link previews a cover image:
`docker compose build --build-arg SITE_URL=https://example.org`, or `SITE_URL=https://example.org node tools/build.mjs`.

## Tests

```sh
node --test
```

## Multi-buffer singles

A single whose folder holds several `.rb` files starting with numbers is one song written as
several buffers. The page combines them in number order, with the `0` buffer (the main one that
calls the others) last, each preceded by a comment naming its file. The share link carries the
combined code, so one Run plays the whole song.

## Add an artist

Create `Compositions/<artist_name>/` with an `Albums/` or `Singles/` folder inside, and optionally
an `about.html` for the text at the top of their page.

## Share links

`tools/build.mjs` builds the same links the editor's Share button does, using the editor's
vocabulary table vendored in `tools/share-table.json`. If Sonic Pi changes that table, links made
with the old one may stop loading. `node tools/build.mjs --check` fetches the live editor's table and
reports whether it still matches; when it differs, replace `share-table.json` with the live table and
rebuild.

## License

The code that builds and serves the site (`tools/`, `site/`, the Docker files) is under the
[MIT License](LICENSE). The license does not cover the music: the pieces in `Compositions/` include
arrangements of other people's songs, and those songs belong to their owners.
