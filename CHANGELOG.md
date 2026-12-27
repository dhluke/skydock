# Changelog

## Unreleased
* `tools/reset-auth.sh`: break-glass reset for a lost API key (backs up `auth.json`, optional `--new-key`, restart + verify, `--dry-run`).
* Docs: "Troubleshooting: Locked Out by API Key" and a lowercase `http://` warning for the SkyDock-Setup page.

## 1.0.0 (initial public release)
* Touch UI + Node.js server (SkyDock backend and browser-only Mock backend).
* Non-destructive art overlay (`data/art/`), single and batch/ZIP upload with review queue; 300 × 300 transparent PNG normalization via optional `sharp`.
* Dump import/upload, profiles, favorites, auto-save, presets.
* Live Pico W heartbeat (header badge, Settings step 3: online/Offline).
* Opt-in API auth with Enable/Rotate/Disable and sync status; flash-once Pico W firmware with in-UI pairing.
* Configurable `PORT` (1-65535, default 8787) and `SKYDOCK_DIRECT_URL`; Docker and Swarm examples.

Reference firmware build SHA-256 (published as GitHub Release assets with their licence notices, not stored in the repository):
* `skydock-picow.uf2`: `d1d23479cbc951eafaa0a981dbdbe24b6d53244fc31d5c53fa1e64ff93c534d3`
* `flash_nuke.uf2`: `f3c3b6a62d2d7e944f336bc2ec73393f00adfbb56b6fa7440ba7ee3d5ad5b49d`
