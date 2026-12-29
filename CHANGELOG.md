# Changelog

## 1.0.3
* **Diagnostics log (Settings → Diagnostics log):** live view (refresh every 2 s) of Pico W events and SkyDock requests with filters (All, Pico, HID, Writes, Errors), Copy and Clear. Kept in server memory only (last 800 entries), rendered as plain text.
* **Request logging:** method, id-only path, status, duration and write outcome (`saved=false reason=…`) per API call. Query strings, headers, tokens, request bodies, dump bytes and client addresses are never logged; IPs, hostnames and long token/hex-like runs are scrubbed as defence in depth. Routine polls are rate-limited; writes, dump loads and errors are always logged.
* **Pico W event upload:** `POST /api/picow/log` (device token or API key) accepts the firmware's RAM-only event ring (HID commands, loads, write-backs, re-presents, USB and link events, counters). `GET /api/picow/logs` and `POST /api/picow/logs/clear` are admin-only and same-origin only.
* **Firmware fix (Pico W firmware 1.3, a release asset; flash it again to get it):** Trap Team streams speaker audio over the portal's HID OUT endpoint with no command prefix. Older firmware parsed those bytes as commands, so random `R`/`A`/`Q`/`W` bytes reset the portal and could overwrite figure blocks. That caused endless re-present loops and "A toy on the Traptanium Portal has a problem". The firmware now detects audio bursts and drops non-zero-padded commands inside them, and drops `Q`/`W` for blocks ≥ 64 without replying.
* **Trap masters:** a trap dump that already contains written save areas can be rejected by the game even though its headers are valid. Blank ("fresh", all data blocks zero) trap dumps are initialised by the game itself and work. If one trap crystal errors while fresh ones do not, blank its data blocks (keep blocks 0-1 and the sector trailers).
* Tests: `test/reqlog.test.js` (log store, scrubbing, rate limit, caps).
* **TRAPS tab** (same pattern as Creation Crystals): saved trap records per profile, blank-trap templates, no duplicate records on auto-save.
* The villain trapped in a trap crystal is decoded from the real dump and shown on the trap card, the template and the TRAP portal slot (including evolved variants).
* Trap write-back guard: torn (header or data CRC), stale (sequence going backwards), lost-backup-area and foreign-tag writes are refused instead of overwriting a saved trap.
* Portal slot labels use two lines (name, then always-visible `Lv X • Y gold`) so long names no longer hide level/gold.
* Creation Crystals load into Player 1/2 (they are playable characters in Imaginators), never the passive Magic Item slot; loading with both player slots full needs an explicit replace.
* Saved Imaginators: repeated saves update the existing record (portal binding now works in any slot, and a lost binding reuses the same-name record) instead of creating duplicates.

## 1.0.2
* **Nicknames now read from real dumps:** the in-game name of an Imaginator (Creation Crystal) or figure is shown automatically, so you no longer have to rename it by hand. The game stores it as single-byte ASCII (upper case) at the start of decrypted block 0x0A / 0x26; the earlier UTF-16 guess never matched real data and fell back to "<Element> Imaginator #N". The UTF-16 reading stays as a fallback. Priority: custom rename > dump nickname > catalog name. Read-only; XP/gold write-back is unchanged. Names must be printable Latin text up to 16 characters; markup and control characters are ignored.
* Tests: real-format nickname cases (both save areas, 16-character name, hostile input).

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
