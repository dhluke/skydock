# Changelog

## Unreleased
* **Figure nicknames:** the optional nickname stored in a figure's save data (UTF-16LE, same best-effort decode as Creation Crystals) is shown when present. Priority: custom rename > dump nickname > catalog name. Read-only; XP/gold write-back is unchanged. Non-Latin, markup or control-character values are ignored.

## 1.0.1
* **Remember this browser:** sliding sessions (default 30 days, `SKYDOCK_SESSION_DAYS` 1-90, renewed on use); unticked = 12 h.
* **Pico W device token:** the Pico W now has its own token (`data/device.json`, hash only), independent of the admin key. Rotating, resetting or disabling the admin key no longer knocks the Pico offline. Older pairings keep working and migrate on the next Rotate Key (or **Re-pair Pico W**). The token is limited to reading state and figure sync.
* **Secret-free auth audit log** (`data/auth-audit.log`): sign-in, session-expired, rotate, reset, device-token-used/rejected and more. Never contains keys, cookies or hashes.
* **Save-the-key sheet:** Copy, Download `.txt` and an "I saved this key" confirmation are required before the sheet closes.
* Fix: the "API key required" modal no longer shows a literal `null`; it now points locked-out admins to the troubleshooting section.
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
