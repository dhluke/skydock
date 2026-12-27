# Assets guide: bring your own art

The portal ships **no copyrighted artwork** in this document set. Drop your own images into the layout below and the UI picks them up from `assets/manifest.json`.

## Folder layout
```
assets/
  manifest.json                  # figureId -> metadata + image paths (served at /assets/manifest.json)
  images/
    characters/                  # one PNG per figure:  {id}.png  
    elements/                    # one PNG per element: magic.png tech.png water.png fire.png earth.png air.png life.png undead.png light.png dark.png
    types/                       # category icons (vehicle, trap, item, ...)
```
The server serves `assets/` read-only under `/assets/*` (path-traversal guarded). Nothing writes here at runtime.

## Image format
* **PNG** only, 8-bit RGBA, **300x300 px square**, transparent or dark-friendly background (the UI sits on a dark navy theme).
* Keep each file under ~200 KB; centre the subject with ~8 % padding.
* Names are lowercase, `[a-z0-9_-]`, matching the figure id regex `^[a-z0-9][a-z0-9_-]{0,63}$`: `spyro.png`, `pop-fizz.png`.

## manifest.json
An object keyed by figure id. Sanitized sample:
```json
{
  "example-figure": {
    "name": "Example Figure",
    "element": "magic",
    "category": "skylander",
    "image": "/assets/images/characters/example-figure.png",
    "fallbackElementIcon": "/assets/images/elements/magic.png",
    "source": "own-art"
  }
}
```
| Field | Meaning |
|---|---|
| `name` | Display name (also used to match uploaded dumps by filename). |
| `element` | One of: magic tech water fire earth air life undead light dark. |
| `category` | skylander giant swapforce trapmaster supercharger sensei vehicle trap item. |
| `image` | Absolute URL path of the portrait. Must start with `/assets/images/`. |
| `fallbackElementIcon` | Shown when `image` is missing or fails to load (404 / bad PNG). Always point it at the figure's element icon so the card never renders empty. |
| `source` | Free text provenance (`own-art`, ...). Informational. |

Rules: the 10 element icons must exist; `image` may be omitted (the fallback icon is then used). Validate with `node tools/validate-art.js` (see `ART_ASSETS.md`).

## NFC dumps (separate from art)
Dumps are imported through the UI (Settings / Collection, "Import / Upload Dumps") and stored server-side under `dumps/` with generated names; see `API.md`. Dumps are not art. They are never served from `assets/`; the dump routes follow the API auth setting (key required only when auth is enabled).
