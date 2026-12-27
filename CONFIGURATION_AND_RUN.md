# SkyDock: configuration and run guide

---

## 📋 Requirements (summary)

| Category | What you need |
|---|---|
| 🔌 **Hardware** (Live mode only; not needed for the Mock portal demo) | **Raspberry Pi Pico W** (RP2040 with CYW43 wireless). The **non-W Pico will NOT work**. Header pins are optional; no soldering required.<br>**Micro-USB data cable** (power + data, **not** charge-only) to flash `skydock-picow.uf2` and connect the Pico W to your console's USB port.<br>*Optional:* check that your console's USB-A port supplies power to the Pico W. |
| 🐳 **Server, Option A** (Docker) | Docker Engine or Docker Desktop with Compose v2 (`linux/amd64` or `linux/arm64`). About 256 MB free RAM and 100–200 MB disk, plus space for your own dumps and uploaded art. |
| 🟢 **Server, Option B** (Standalone) | Node.js **18+** on macOS, Linux or Windows. No required dependencies; optional `sharp` (`npm install --omit=dev`) enables art upload and normalization. |
| 📶 **Network** | **2.4 GHz Wi-Fi** (802.11b/g/n); the Pico W does **not** support 5 GHz. The Pico W and the SkyDock Server must reach each other on your local network on `PORT` (default `8787`, plain HTTP). |
| 🖥️ **Browser** | Any modern desktop, tablet or mobile browser. |
| 🎨 **Your own assets (BYO)** | NFC dumps from figures you own and artwork you are licensed to use. None are bundled in this repo. |

Pick **one** server option (Docker or Standalone). Hardware is only needed for Live mode.

---

## 🎮 Compatibility

### Consoles & emulators (Pico W USB portal)

| Platform | Status |
|---|---|
| **PlayStation 4 (PS4)** | ✅ Tested & working |
| **PlayStation 5 (PS5)** | ✅ Tested & working (running PS4 Skylanders titles) |
| **PlayStation 3 (PS3)** | 🟡 Expected compatible (standard USB portal HID). Community reports welcome. |
| **Wii / Wii U** | 🟡 Expected compatible (standard USB portal HID). Community reports welcome. |
| **PC emulators** (e.g. RPCS3, Cemu, Dolphin) | 🟡 Expected compatible when USB passthrough / HID is configured. Community reports welcome. |
| **Xbox 360 / Xbox One / Series** | ❌ Not supported (Xbox portals require proprietary Microsoft security chips) |

"Tested" means verified by the maintainers on real hardware. "Expected compatible" means untested: it should work because the portal uses the standard USB portal HID interface, but it has not been verified.

### Control devices (Web UI)

Any modern browser on the same local network can control the portal.

| Device | Notes |
|---|---|
| **Phones & tablets** (iOS / iPadOS / Android) | Touch-friendly layout designed for couch use. Tip: use "Add to Home Screen" for an app-like experience. |
| **Desktop / laptop** (Windows / macOS / Linux) | Chrome, Edge, Firefox, Safari. |
| **Kiosk / wall-mounted touchscreen** | Supported. |

### SkyDock Server host

See **Requirements (summary)** above: Docker (`linux/amd64` and `linux/arm64`), or standalone Node.js 18+ on Windows, macOS and Linux.

---

## 📦 Prerequisites
* Node.js 18+ (no required npm dependencies; optional `sharp` enables Settings → Upload Character Art: `npm install --omit=dev` in the app folder. For the Alpine container also add the musl binaries: `npm install --no-save --force @img/sharp-linuxmusl-x64@0.35.6 @img/sharp-libvips-linuxmusl-x64`, run once on the host that holds the files). Optional: Docker (Swarm for multi-node), Python 3.8+ (`scripts/configure-picow.py`, tests), a Raspberry Pi Pico W and a PC with USB.
* Your own art + manifest: see `ART_ASSETS.md`. Your own NFC dumps (imported in the UI).

---

## ⚙️ Configuration (`.env`)
`cp .env.example .env`, edit, never commit it. Variables: `HOST` (default `127.0.0.1`), `PORT` (integer 1-65535, default `8787`; **invalid values abort startup**), `SKYDOCK_DIRECT_URL` (plain `http://host:port` for the Pico W; must include your PORT), `SKYDOCK_API_KEY`, `API_AUTH_ENABLED=0`, `ALLOWED_ORIGINS`, `DATA_ROOT` (Swarm).
If `SKYDOCK_DIRECT_URL` is empty the UI derives the direct URL from the page address and `PORT`.

### Changing PORT away from 8787
Everything that connects to the SkyDock Server must be told: (1) host/VLAN firewall: allow TCP `<PORT>` from the Pico W's and tablets' VLAN/subnet to the server and remove the old `8787` rule (e.g. `nft add rule inet filter input tcp dport <PORT> accept` or the equivalent in your router/firewall rule set); (2) reverse-proxy upstream; (3) `SKYDOCK_DIRECT_URL`; (4) the **server URL on the Pico W** (SkyDock-Setup page, or `scripts/configure-picow.py --frontend-url http://<ip>:<PORT>`); (5) Docker/Swarm published port (the stack file follows `PORT`).

---

## ▶️ Run locally
```bash
set -a; . ./.env; set +a
node --check server.js && node server.js        # or: ./start.sh <LAN-IP> [PORT]
```
Open `http://127.0.0.1:<PORT>/`. Use `HOST=0.0.0.0` (or a LAN IP) for tablets and the Pico W; with auth off the server prints a warning.

---

## 🌍 Cross-platform (script only)
SkyDock is distributed as source: no `.exe`, SEA or other compiled binaries. Install Node.js 18+ and run:
* macOS / Linux: `set -a; . ./.env; set +a; node server.js`
* Windows PowerShell: `$env:HOST="0.0.0.0"; $env:PORT="8787"; node server.js` (or set the variables in System settings)
Allow the TCP port in the OS firewall (Windows: `New-NetFirewallRule -DisplayName SkyDock -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow`).

---

## 🐳 Docker (one multi-arch image)
A single image serves standalone Docker, Compose and Swarm. Published image: `ghcr.io/dhluke/skydock` (`latest` = main, `X.Y.Z` = release tags), built for `linux/amd64` and `linux/arm64` by `.github/workflows/publish-ghcr.yml`.

**GHCR visibility (one-time):** new GHCR packages start private. After the first successful publish, open GitHub → Packages → `skydock` → Package settings → Change visibility → **Public** if the image should be pullable without login. Until then use `docker login ghcr.io` with a token that has `read:packages`.

Self-build for both architectures instead:
```bash
docker buildx build --platform linux/amd64,linux/arm64 -t <registry>/skydock:1.0.1 --push .
```
Standalone (state in `./data ./dumps ./profiles`, which must exist and be writable by uid 1000):
```bash
mkdir -p data dumps profiles && chown 1000:1000 data dumps profiles
docker run -d --name skydock --restart unless-stopped --read-only --cap-drop ALL --security-opt no-new-privileges:true --user 1000:1000 --tmpfs /tmp \
  -e HOST=0.0.0.0 -e PORT=${PORT:-8787} -p ${PORT:-8787}:${PORT:-8787} \
  -v "$PWD/data":/app/data -v "$PWD/dumps":/app/dumps -v "$PWD/profiles":/app/profiles \
  <registry>/skydock:1.0.1
```
Compose: `docker compose up -d` (pulls the published image; state in named volumes `skydock-data`, `skydock-dumps`, `skydock-profiles`; optional `cp .env.example .env` to set `PORT`, which is the **host** port, the container always listens on 8787). Self-built: `docker compose -f compose.yml -f compose.build.yml up -d --build`. Your own art/manifest (`assets/`) can be bind-mounted read-only at `/app/assets`. Local development without building: `node:22-alpine` with `-v "$PWD":/app:ro -w /app node server.js` also works.

---

## 🐝 Swarm
Published image: `PORT=8787 DATA_ROOT=/srv/skydock docker stack deploy -c swarm/docker-stack.yml skydock` (create `data dumps profiles` under `DATA_ROOT` on every node, `chown 1000:1000`; state is file-based so keep **one replica** and use shared storage for failover or pin the task to one node). Alternative bind-mounted-code layout:
`DATA_ROOT=/srv/skydock PORT=8787 docker stack deploy -c swarm/skylander-portal.stack.yml skydock`. Copy the app files into `DATA_ROOT` on a filesystem shared by all nodes (mkdir `data dumps profiles`, uid 1000). Use the same image (or the `node:22-alpine` + bind-mount layout in the stack file). One replica, read-only code mount, memory limit 256 MB. Keep SQLite-style or database data off network filesystems.

---

## 🧹 Clean-flash the Pico W
1. Hold **BOOTSEL**, plug the Pico W into the PC, it mounts as `RPI-RP2`.
2. Copy Raspberry Pi's official `flash_nuke.uf2` (get it from the [Raspberry Pi "Resetting flash memory" documentation](https://www.raspberrypi.com/documentation/microcontrollers/pico-series.html#resetting-flash-memory); not hosted in this repo; wipes flash, incl. any saved Wi-Fi/key). Wait for it to reboot into BOOTSEL again.
3. Copy `skydock-picow.uf2` (download [skydock-picow.uf2](https://github.com/dhluke/skydock/releases/latest/download/skydock-picow.uf2) and [SHA256SUMS](https://github.com/dhluke/skydock/releases/latest/download/SHA256SUMS), then run `sha256sum -c --ignore-missing SHA256SUMS`; or use your own build; the `/releases/latest/download/...` links work once the first non-draft release is published, with `skydock-picow.uf2`, `SHA256SUMS` and `THIRD_PARTY_NOTICES.md` attached via GitHub Releases, not tracked in Git; if you place it in `public/` it is also offered under **Settings → Pico W setup & pairing**).
4. The Pico W starts a **SkyDock-Setup** Wi-Fi network: join it, browse to `http://192.168.4.1` (plain HTTP), enter your Wi-Fi, the server's `http://<ip>:<PORT>` URL, IP mode and USB mode, Save. It reboots and connects with auth OFF. No Wi-Fi password or key is compiled into the firmware.
   > **Warning (mobile users):** type the server URL with a **lowercase `http://`**. Phone keyboards usually auto-capitalize the first letter (`Http://<ip>:<PORT>`), and the field is **case-sensitive**, so the connection fails. Disable auto-capitalization or fix the first letter before saving.
5. The header badge shows **SkyDock** while the Pico W heartbeat is fresh and **OFFLINE** otherwise.
Reset later: plug in and hold BOOTSEL ~3 s in the first 10 s (setup AP again). Serial fallback: `python3 scripts/configure-picow.py --help` (writes `picow-config.json` with secrets: 0600, git-ignored).

---

## 🔐 API auth (opt-in)
Settings → **Pico W setup & pairing**, step 3: **Enable + Generate Key** (shown once; store it in a password manager), **Rotate Key**, **Disable Auth**. The key is pushed to the connected Pico W before the server locks; the response says whether the device acknowledged. Alternatively set `SKYDOCK_API_KEY` (env wins over the UI) or `API_AUTH_ENABLED=0`. Use `Authorization: Bearer <key>` or `X-API-Key`. Over plain `http://` the key is visible to anyone sniffing the LAN: use a trusted VLAN or an HTTPS reverse proxy for browsers. The mode selector in Settings offers **SkyDock (Live)**, which connects to your Pico W, and **Mock portal (Demo)**, which keeps state in your browser.

---

## 🧪 Tests
```bash
for f in server.js art.js auth.js picow.js dumps.js profiles.js presets.js ws.js public/app.js; do node --check $f; done
node test/auth.test.js; node test/picow.test.js; node test/profiles.test.js; node test/presets.test.js; node test/crystals.test.js; node test/art.test.js; node test/art-batch.test.js; node test/parse-real.test.js
python3 -I test/test_configure_picow.py
node tools/validate-art.js
```

---

## 🛟 Troubleshooting: Locked Out by API Key

**Symptoms.** The portal shows "API key required" and API calls return `401 {"error":"API key required"}` (`/api/health` and `/api/auth/status` still answer). Usually the browser dropped its session (expired cookie, other browser or profile) and the key was not saved. After a reset the header may also show "PICO W: OFFLINE".

**Why the key cannot be recovered.** The key is shown once, when it is generated. The server stores only a one-way SHA-256 hash in `data/auth.json` (mode 0600), which cannot be reversed. **Check first** whether `SKYDOCK_API_KEY` is set in the service environment (`GET /api/auth/status` reports `"source":"env"`): then the key comes from the environment, Settings cannot change it, and deleting `auth.json` does nothing. Read the value from wherever you set it (`.env`, stack file), or change it there.

**Reset procedure.** Run on the host that can reach the data directory (the HTTP API itself needs the key). Nothing is deleted: `auth.json` is moved to `auth.json.pre-reset-<timestamp>` (0600).

```bash
tools/reset-auth.sh --data-dir <DATA> --dry-run                      # show what would happen
tools/reset-auth.sh --data-dir <DATA> --restart docker:<container>   # or swarm:<service> / systemd:<unit>
tools/reset-auth.sh --data-dir <DATA> --new-key --restart docker:<container>   # also installs a new key, printed once
```

* The script refuses to run while `SKYDOCK_API_KEY` is set in its own environment. Unset it (and remove it from the service environment), then run it again.
* It asks you to type `RESET` (use `--yes` to skip). It never prints an old key or any hash; `--new-key` stores only the hash and prints the plaintext key once on stdout.
* **Restart is required**: the server caches auth in memory, so changing the file alone is not enough. Without `--restart` the script prints the options (`docker service update --force <service>`, `docker restart <container>`, `systemctl restart <unit>`; or set `PORTAL_RESTART_CMD`).
* After a default reset the portal is **open to anyone on the network**. Go to Settings → API auth → **Enable + Generate Key** immediately, copy the key into a password manager, and verify: an unauthenticated `GET /api/slots` returns 401, with the key 200.
* Docker named volume: pass the volume's mountpoint as `--data-dir` (run with `sudo`), e.g. `docker volume inspect -f '{{.Mountpoint}}' <project>_skydock-data`.
* There is deliberately no HTTP endpoint to read or reset the key.

**The Pico W after a reset (v1.0.1+).** The Pico W has its own **device token**, stored on the server as a separate hash in `device.json`. Resetting, rotating or disabling the admin key does **not** touch it, so a Pico W paired on v1.0.1 or later keeps working through every reset. `tools/reset-auth.sh` never touches `device.json`.

**Pico W paired before v1.0.1 (one-time migration).** Older pairings stored the *admin key* on the Pico W. They keep working unchanged until that key changes. To move one to a device token, do this once: while the Pico W is online and still accepted, click **Rotate Key** in Settings (it receives the device token automatically). If it is already locked out (it holds a key the server no longer accepts, status `needs-reset`): hold **BOOTSEL ~3 s** (pairing mode, `pairing_mode: true` in `GET /api/picow/status`), then click **Re-pair Pico W**. Recovery options, in order of preference:

1. Hold **BOOTSEL ~3 s** (pairing mode, `pairing_mode: true`), **then** use Enable + Generate Key (or Rotate Key) in Settings.
2. Already offline: hold BOOTSEL ~3 s, then Settings → Rotate Key.
3. USB serial (if a COM port appears; replug if not): `python3 scripts/configure-picow.py --help` to inspect and re-provision.
4. Last resort: wipe the flash with `flash_nuke.uf2`, re-flash `skydock-picow.uf2` and redo the SkyDock-Setup Wi-Fi step.

**Sessions, device token and audit log (v1.0.1).**
* **Remember this browser** (ticked by default on the sign-in sheet) keeps you signed in for **30 days** (`SKYDOCK_SESSION_DAYS`, 1-90) and renews the cookie each time you use the portal; unticked, the session lasts 12 hours. The cookie is `HttpOnly; SameSite=Strict` (plus `Secure` over HTTPS). Rotating or resetting the admin key signs every browser out.
* **Audit log:** `data/auth-audit.log` (mode 0600, one JSON line per event: `sign-in`, `sign-in-failed`, `sign-out`, `session-expired`, `enable`, `rotate`, `disable`, `reset`, `device-pair`, `device-token-used`, `device-token-rejected`). It records time, source address and a short reason code, and never a key, cookie or hash. Rotates to `auth-audit.log.1` at 1 MB.
* **Device token scope:** the Pico W token can read state and sync figures (`GET` plus `POST /api/portal/sync/*`). It cannot change settings, auth, art or clear the portal.
* **Trusted-network mode** (skipping the key on a trusted LAN) is intentionally not implemented; auth stays off by default and opt-in.

| What you see | Likely cause | Fix |
|---|---|---|
| Portal asks for a key you do not have | Auth enabled, key not saved | Run `tools/reset-auth.sh`, then enable auth and save the new key |
| Reset done but still asks for a key | Service not restarted, or `SKYDOCK_API_KEY` set | Restart the service; check the service environment |
| Pico W "OFFLINE" after enabling/rotating | Paired before v1.0.1 (holds the old admin key), or not eligible for the push (`needs-reset`) | Hold BOOTSEL ~3 s, then **Re-pair Pico W**. Paired on v1.0.1+: should not happen; check Wi-Fi and the firewall row below |
| `last_http=-1` on the Pico W | Firewall between the Pico's VLAN and the portal | Allow the Pico's VLAN to reach the portal's IP and port (include the Swarm VIP if used) |
| Header says "Portal: unreachable" | Portal down, or the sign-in page is blocking polling | Check the service; sign in again |
| "fn is not a function" on Enable | Old UI build | Update to the current `public/app.js` |
| Sign-in works but you are logged out again a day later | "Remember this browser" was unticked (12 h session), or the key was rotated | Tick **Remember this browser** (30 days by default, renewed on use) |
| Sign-in modal shows nothing under SIGN IN / says `null` | Old UI build | Update to v1.0.1 and hard-refresh |

---

## 🔧 Troubleshooting
* `FATAL: invalid PORT`: use an integer 1-65535. Port in use (`EADDRINUSE`): pick another PORT or stop the other process.
* UI loads but the Pico W shows OFFLINE: wrong server URL or port on the Pico W, firewall/VLAN blocking `<PORT>`, or Wi-Fi VLAN mismatch. Check the setup page URL and `curl http://<ip>:<PORT>/api/health`.
* 401 after enabling auth: the Pico W missed the key push; reset it (BOOTSEL) and re-pair, or Disable Auth from a logged-in browser.
* Art upload says "image engine (sharp) is not installed" (503): install `sharp` as above. Uploaded art lives in `data/art/` (already writable in Docker/Swarm); build-time art in `assets/` still works.
* Missing portraits: run `node tools/validate-art.js`; fix paths in `assets/manifest.json`.
* Dump upload rejected: extensions `.bin .dump .sky .nfc .zip`, 16 KB per dump.
* Docker "permission denied" on `data/`: `chown -R 1000:1000 data dumps profiles`.
