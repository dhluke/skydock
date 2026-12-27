# Custom character art (in-UI upload or build-time workflow)

SkyDock ships no copyrighted artwork. You supply your own PNGs and a manifest. Two ways to add art:

1. **In the UI:** Settings → **Upload Character Art**. Pick the figure (searchable list; a dropped filename that matches a figure name/id preselects it), drop or choose a PNG, JPG or WebP, press Upload. No AI is involved. The SkyDock Server checks the file signature (not the extension), limits (≤ 8 MB, ≤ 16 megapixels, 32–8192 px per side), applies EXIF orientation, strips all metadata, fits the image **inside 300 × 300 px without cropping** on a transparent background, and saves an RGBA PNG. The filename comes only from the selected figure id, never from the upload. Result: `data/art/<id>.png` plus the overlay `data/art/manifest.json` (merged over `assets/manifest.json`, served as `/assets/custom/<id>.png`); previous versions are kept as `*.bak`. It is behind API auth when auth is enabled, same-origin only. Needs the optional `sharp` package (`node_modules/`, see CONFIGURATION_AND_RUN.md); without it uploads answer 503 and the rest of the app works. Re-uploading replaces the earlier UI upload; to remove one, delete `data/art/<id>.png` and its manifest row and restart.
2. **Build time (still works):** put PNGs in `assets/images/characters/` and edit `assets/manifest.json` as below; `assets/` stays read-only at runtime. UI uploads take precedence over the build-time image for the same id.

**Batch / ZIP upload:** the same Settings panel accepts a ZIP of images (≤ 32 MB, ≤ 150 entries, ≤ 96 MB inflated in total; encrypted/zip64 archives, absolute paths and `..` segments are rejected). Each entry is checked by magic bytes and pixel limits, then matched to a figure by file name. Exact matches are applied; **ambiguous or unmatched files go to a review queue** where you pick the figure (or skip) before anything is written. Every applied image goes through the same normalization as a single upload and lands in the `data/art/` overlay; the base `assets/` is never modified.

Dumps are uploaded separately (Settings → Import / Upload Dumps).

## 1. Naming and ID mapping
* The manifest key is the **figure id**, matching `^[a-z0-9][a-z0-9_-]{0,63}$` (lowercase letters, digits, `_`, `-`; max 64 chars; must start with a letter or digit), e.g. `spyro`, `pop-fizz`.
* The id must equal the `id` of the figure in `public/library.json`; an entry whose id is not in the library is never shown.
* Portrait file: `assets/images/characters/<name>.png`. By convention `<name>` is the figure id; a prefix such as `my_<id>.png` is allowed because the manifest `image` field is the source of truth, not the filename.
* Element icons are required: `assets/images/elements/{magic,tech,water,fire,earth,air,life,undead,light,dark}.png`. Category icons go in `assets/images/types/`.
* File names use `[A-Za-z0-9_-]` only, extension `.png`, no spaces, no `..`.

## 2. Manifest keys (`assets/manifest.json`)
```json
{ "my-figure": { "name": "My Figure", "element": "fire", "category": "skylander",
    "image": "/assets/images/characters/my-figure.png",
    "fallbackElementIcon": "/assets/images/elements/fire.png", "source": "own-art" } }
```
`name` display name · `element` one of the 10 above · `category` skylander giant swapforce trapmaster supercharger sensei vehicle trap item · `image` URL path starting `/assets/images/` · `fallbackElementIcon` shown when the image is missing/broken (always set it) · `source` free-text provenance.

## 3. Format and size
* **Build-time files: PNG only** (8-bit RGBA); the validator and manifest rules do not accept WebP/JPEG. The in-UI upload accepts PNG/JPG/WebP and always produces a 300 × 300 PNG.
* Recommended **300 × 300 px**, square; accepted 128–1024 px per side, a warning if the aspect ratio is >25 % off square.
* Transparent background, or one that suits the dark navy UI; centre the subject with ~8 % padding.
* Recommended ≤ 200 KB per file; **hard limit 1 MB** (validator error).

## 4. Stage, resize, validate, build
```bash
mkdir -p assets/images/characters
# resize + keep alpha (ImageMagick example; any tool works)
magick in.png -resize 300x300 -background none -gravity center -extent 300x300 assets/images/characters/my-figure.png
# add/edit the entry in assets/manifest.json, then validate (read-only, never writes):
node tools/validate-art.js            # exit 1 on errors: bad ids, missing/non-PNG files, path escapes, oversize
node server.js                        # restart: the manifest is read at startup
```
Settings → "Art & dump status" shows the number of manifest entries after restart.

## 5. Runtime vs build separation
* **Runtime (Docker/Swarm):** `assets/` is mounted read-only. To change art, update the files on the host (or rebuild your image), run the validator, then restart/redeploy the service.
* **Dev/build:** the helper scripts in `tools/` (`map_assets.js`, `fetch_skylander_assets.py`, `validate-art.js`) are optional asset-preparation utilities that work on files you supply locally; they are not needed for custom art and are not run by the server.
* Never place art under `data/` or `dumps/`; the server will not serve it from there.
