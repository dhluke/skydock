# SkyDock

SkyDock is a touch-friendly web app for a Skylanders-style "Portal of Power" built on a Raspberry Pi Pico W. It manages figure slots, profiles and save slots, favorites, and your own NFC dumps and artwork.

**How it works:** SkyDock has two parts.

* **SkyDock Server:** the web UI and API. It runs on a computer, NAS or Raspberry Pi, using Docker or Node.js.
* **Pico W:** the USB portal emulator that plugs into your console. It talks to the SkyDock Server over plain HTTP on your local network.

<p align="center">
  <img src="assets/screenshots/portal-dashboard.webp" alt="SkyDock portal dashboard: five portal slots, element filters and a figure grid" width="900">
  <br>
  <em>✨ Beautiful, touch-friendly Portal of Power dashboard running on Raspberry Pi Pico W</em>
</p>

<p align="center">
  <a href="#2-minute-setup"><b>🚀 2-minute setup</b></a> ·
  <a href="#showcase"><b>🖼 Showcase</b></a> ·
  <a href="#step-2-flash-the-pico-w-required-for-hardware"><b>🔌 Pico W firmware</b></a> ·
  <a href="CONFIGURATION_AND_RUN.md"><b>⚙ Configuration</b></a> ·
  <a href="API.md"><b>📡 API</b></a>
</p>

> *Screenshots show the built-in **Mock portal** data with generic placeholder art and invented figure names. No game artwork is included in this repository.*

> **Bring your own assets (BYO).** SkyDock ships **no** Skylanders artwork, dumps, game data or firmware blobs from any game publisher. You supply your own character art and your own NFC dumps, made from figures you own. See [Responsible use](#responsible-use). "Skylanders", "Portal of Power" and related names are trademarks of their respective owners; SkyDock is an independent hobby project, not affiliated with or endorsed by them.

---

## 📋 Requirements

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

See **Requirements** above: Docker (`linux/amd64` and `linux/arm64`), or standalone Node.js 18+ on Windows, macOS and Linux.

---

## 🚀 2-minute setup

| Step | What it does | Jump to |
|---|---|---|
| 🐳 **Step 1A — Docker / Compose** (recommended) | Run the SkyDock Server (no build step, multi-arch `amd64` + `arm64`) | [Option A](#option-a-docker--compose) |
| 🟢 **Step 1B — Standalone Node.js** | Run the SkyDock Server (macOS, Linux, Windows; no `.exe` or compiled binaries) | [Option B](#option-b-standalone-node) |
| 🔌 **Step 2 — Pico W Firmware** (required for hardware) | One-time flash, then pair in the UI (skip this if you only use Demo mode) | [Step 2](#step-2-flash-the-pico-w-required-for-hardware) |

```text
  docker compose up -d      →   open http://<host>:8787   →   flash the Pico W once   →   pair in Settings
        (or node server.js)           (UI + Demo mode)         (skydock-picow.uf2)       (status: Connected)
```

Then open **http://\<host\>:8787** (change the port with `PORT`, see [`CONFIGURATION_AND_RUN.md`](CONFIGURATION_AND_RUN.md)).

> [!TIP]
> Just want to try the UI with no Pico W? Open the web app and switch to **Mock portal (Demo)** in Settings. Your state stays in your browser.

> [!IMPORTANT]
> The container package must exist before `docker pull` works. If the GHCR package is private, set it to **Public** once after the first publish: GitHub Packages → *skydock* → Package settings.

### Step 1: Start the SkyDock Server (pick one)

#### Option A: Docker / Compose
Zero build, multi-arch (`amd64` + `arm64`).

```bash
curl -fLO https://raw.githubusercontent.com/dhluke/skydock/main/compose.yml
docker compose up -d
```

This pulls `ghcr.io/dhluke/skydock:latest`. Data lives in named volumes.

Without Compose:

```bash
docker pull ghcr.io/dhluke/skydock:latest
```

Swarm: [`swarm/docker-stack.yml`](swarm/docker-stack.yml) (one replica, file-based state, shared storage or a node pin).

#### Option B: Standalone Node
Node 18+. macOS, Linux and Windows. No `.exe` or compiled binaries.

```bash
git clone https://github.com/dhluke/skydock.git
cd skydock
node server.js
```

It listens on `127.0.0.1:8787` by default. Set `HOST=0.0.0.0` for tablets and the Pico W. The command is the same in Windows PowerShell.

### Step 2: Flash the Pico W (required for hardware)
With the SkyDock Server running (Option A or B), flash the Pico W once so your console sees the portal. Skip this if you are only trying Demo mode in your browser.

1. Download the firmware and checksums:
   * Firmware: [`skydock-picow.uf2`](https://github.com/dhluke/skydock/releases/latest/download/skydock-picow.uf2)
   * Checksums: [`SHA256SUMS`](https://github.com/dhluke/skydock/releases/latest/download/SHA256SUMS)
2. Verify before flashing (from the download folder):

   ```bash
   sha256sum -c --ignore-missing SHA256SUMS
   ```

3. Hold **BOOTSEL**, plug in the Pico W, and drop `skydock-picow.uf2` on the `RPI-RP2` drive.
4. Join the **SkyDock-Setup** Wi-Fi network the Pico W starts, open `http://192.168.4.1`, and enter your Wi-Fi and the server URL.

   > [!WARNING]
   > Type the server URL with a **lowercase `http://`** (for example `http://<ip>:8787`). Phone keyboards usually auto-capitalize the first letter (`Http://<ip>:8787`), and this field is **case-sensitive**: a capital `H` makes the connection fail. Turn off auto-capitalization or fix the first letter before saving.
5. Pair in **Settings → Pico W setup & pairing**.

Need a clean slate first? Use Raspberry Pi's official [`flash_nuke.uf2`](https://www.raspberrypi.com/documentation/microcontrollers/pico-series.html#resetting-flash-memory) (see "Resetting flash memory"). It is not hosted here.

> [!NOTE]
> The `/releases/latest/download/...` links work as soon as the first non-draft release is published. The `.uf2`, `SHA256SUMS` and `THIRD_PARTY_NOTICES.md` are attached to that release via GitHub Releases and are not tracked in Git. Details: [Pico W firmware](#pico-w-firmware).

---

## 🖼️ Showcase

### Main dashboard
<p align="center"><img src="assets/screenshots/portal-dashboard.webp" alt="Main dashboard" width="900"></p>

Five portal slots (two players, vehicle, trap, magic item/crystal), element filters, favorites (★), search, profile/save-slot pill, auto-save badge and the live Pico W status badge in the header.

### Pick a figure, load a slot
<p align="center"><img src="assets/screenshots/figure-detail.webp" alt="Figure sheet with auto-assign and replace buttons" width="800"></p>

Tap a card to auto-assign it to the right slot, or replace a specific one.

### Settings and Pico W pairing
<p align="center"><img src="assets/screenshots/settings-pairing.webp" alt="Settings: Pico W setup and pairing, art and dump status, upload character art" width="900"></p>

The 3-step Pico W setup (clean flash, Wi-Fi, live status and API auth), the live heartbeat badge, and the opt-in API key.

![Settings -> Diagnostics log](docs/diagnostics-log.png)

### Non-destructive art overrides and batch import
The same Settings page shows **Art & dump status**, **Upload Character Art** (single image or ZIP batch with a review queue) and **Import / Upload Dumps**. Uploads land in a `data/art/` overlay; the base `assets/` are never modified. See [`ART_ASSETS.md`](ART_ASSETS.md).

### Phone, tablet and desktop
<p align="center"><img src="assets/screenshots/responsive.webp" alt="Desktop, tablet and phone layouts side by side" width="900"></p>

---

## ✨ Features
* **Live mode vs. Demo mode (Settings):** **SkyDock (Live)** connects this web app to your Pico W hardware portal emulator. **Mock portal (Demo)** keeps state in your browser so you can try the UI, profiles, favorites, and card slots with no Pico W required.
* **Live heartbeat:** the header badge and Settings → Pico W setup & pairing (step 3) show *SkyDock online* while the Pico W heartbeat is fresh (about 15 s) and *Offline* otherwise.
* **Non-destructive art overrides:** uploaded art goes to a `data/art/` overlay merged over the immutable base `assets/` (`manifest.json` + `images/`). Base files are never overwritten. Every upload is normalized to a 300 × 300 transparent PNG (fit inside, no crop) with EXIF/metadata stripped, using the optional `sharp` package.
* **Single and batch art upload:** one figure at a time, or a ZIP (≤ 32 MB, ≤ 150 files). Magic-byte checks (not extensions), pixel-bomb and zip-bomb limits, path-traversal / zip-slip rejection, and a **review queue** for ambiguous filename matches. See [`ART_ASSETS.md`](ART_ASSETS.md).
* **Dump import:** `.bin .dump .sky .nfc .zip`, 16 KB per dump, size/magic/path checks, bounded zip extraction, server-generated file names.
* **Profiles, favorites, auto-save:** multiple profiles with save slots, favorites and presets, written atomically.
* **Opt-in API auth (default OFF):** Settings → Pico W setup & pairing → step 3: Enable + Generate Key, Rotate, Disable, with sync status. The key is pushed to the Pico W before the server locks.
* **Diagnostics log:** Settings → Diagnostics log shows Pico W events (HID commands, loads, write-backs, re-presents) next to SkyDock requests, live, with All / Pico / HID / Writes / Errors filters plus Copy and Clear. RAM only (last 800 entries); no tokens, bodies, dump bytes or addresses are stored.
* **Configurable port:** `PORT` (default 8787, integer 1-65535, invalid values abort startup) and `SKYDOCK_DIRECT_URL`.
* **Pico W firmware workflow:** flash once, pair from the UI. Plain HTTP only (see [`SECURITY.md`](SECURITY.md) for the trade-off).

---

## ⚡ Quick start
```bash
cp .env.example .env              # edit; never commit .env
node server.js                    # Node 18+, no required dependencies
# open http://127.0.0.1:8787/
npm install --omit=dev            # optional: sharp, enables art upload
```
Docker, Compose-style `.env`, Swarm, firewall rules for a custom `PORT`, and the Pico W clean-flash/pairing steps: [`CONFIGURATION_AND_RUN.md`](CONFIGURATION_AND_RUN.md). HTTP contract: [`API.md`](API.md).

---

## 🔌 Pico W firmware
The firmware (`skydock-picow.uf2`) is **not stored in this repository** (no binaries in Git history). It bundles third-party components (Pico SDK, lwIP, TinyUSB, Infineon CYW43 firmware) with their own notice requirements, so it is published only as a **GitHub Release asset** together with `SHA256SUMS` and the licence notices:

| File | Latest release | Pinned (replace `vX.Y.Z`) |
|---|---|---|
| `skydock-picow.uf2` | `https://github.com/dhluke/skydock/releases/latest/download/skydock-picow.uf2` | `https://github.com/dhluke/skydock/releases/download/vX.Y.Z/skydock-picow.uf2` |
| `SHA256SUMS` | `https://github.com/dhluke/skydock/releases/latest/download/SHA256SUMS` | `https://github.com/dhluke/skydock/releases/download/vX.Y.Z/SHA256SUMS` |
| notices | `https://github.com/dhluke/skydock/releases/latest/download/THIRD_PARTY_NOTICES.md` | same pattern |

(The links work once the first release is published.) Prefer pinned URLs for reproducible setups.

* **`flash_nuke.uf2`** is Raspberry Pi's official flash-erase image. Get it from the [Raspberry Pi "Resetting flash memory" documentation](https://www.raspberrypi.com/documentation/microcontrollers/pico-series.html#resetting-flash-memory); it is not hosted in this repository.
* **Use firmware 1.3 or newer for Trap Team.** Earlier builds treated the portal speaker audio stream as commands, which caused re-present loops and "A toy on the Traptanium Portal has a problem". See [`CHANGELOG.md`](CHANGELOG.md).
* **Building the firmware yourself:** use the Pico SDK with the Pico W board selected, e.g. `cmake -DPICO_BOARD=pico_w ..` (a plain `pico` build has no Wi-Fi and will not work). Wi-Fi settings and the API key are never compiled in.
* **Verify before flashing:**
```bash
curl -fLO https://github.com/dhluke/skydock/releases/latest/download/SHA256SUMS
sha256sum -c --ignore-missing SHA256SUMS      # macOS: shasum -a 256 -c SHA256SUMS
# Windows PowerShell: Get-FileHash .\skydock-picow.uf2 -Algorithm SHA256
```
* **Optional local copy:** for a self-hosted or Docker bundle you may place `skydock-picow.uf2` in `public/` and `flash_nuke.uf2` in `public/downloads/` (git-ignored). Settings then offers them for download and shows their live SHA-256, which you compare with `SHA256SUMS`.

---

## 🖥️ Run it (macOS, Linux, Windows) and Docker
SkyDock is a plain Node.js script: `node server.js` works the same on macOS, Linux and Windows (PowerShell: `$env:PORT=8787; node server.js`). There are no `.exe`, SEA or other compiled binaries. For containers, one multi-arch image (`linux/amd64`, `linux/arm64`) built from the included `Dockerfile` runs standalone, with Compose (`compose.yml`) or on Docker Swarm (`swarm/docker-stack.yml`). State is file-based under `data/`, `dumps/` and `profiles/`; set `PORT` to change the listen port. Details, firewall/VLAN notes and examples: [`CONFIGURATION_AND_RUN.md`](CONFIGURATION_AND_RUN.md).

---

## 🧪 Tests
```bash
for f in server.js reqlog.js art.js auth.js picow.js dumps.js profiles.js presets.js ws.js public/app.js; do node --check $f; done
for t in auth session picow profiles presets crystals port art art-batch; do node test/$t.test.js; done
node --test test/reqlog.test.js
python3 -I test/test_configure_picow.py
```
Tests spawn scratch servers and never touch your `data/`, `dumps/` or `profiles/`.

---

## 🤝 Responsible use
* Only use dumps from figures you own and art you created or are licensed to use. Do not redistribute copyrighted artwork, dumps, or game data.
* The helper scripts under `tools/` (`fetch_skylander_assets.py`, `gen-library.js`, `map_assets.js`, `build-figure-meta.py`, `validate-art.js`) only work on files **you** supply locally; none of them downloads content. Do not add scrapers for third-party artwork to this project.
* SkyDock is meant for a trusted local network. Do not expose it to the internet.

---

## 🙏 Credits and sources
SkyDock's own code is MIT-licensed. It relies on [Node.js](https://nodejs.org) (MIT) and the optional [sharp](https://github.com/lovell/sharp) / libvips image library (Apache-2.0 / LGPL-3.0-or-later). The Pico W firmware builds on the [Raspberry Pi Pico SDK](https://github.com/raspberrypi/pico-sdk) (BSD-3-Clause), [lwIP](https://savannah.nongnu.org/projects/lwip/) (BSD-3-Clause), [TinyUSB](https://github.com/hathach/tinyusb) (MIT) and Infineon's CYW43 Wi-Fi firmware (Infineon Permissive Binary License); `flash_nuke.uf2` comes from Raspberry Pi's `pico-examples`. The NFC dump format follows publicly documented community research, implemented independently. Full notices: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

---

<a id="troubleshooting-locked-out-by-api-key"></a>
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

## 📚 Documents
[`CONFIGURATION_AND_RUN.md`](CONFIGURATION_AND_RUN.md) · [`ART_ASSETS.md`](ART_ASSETS.md) · [`ASSETS_GUIDE.md`](ASSETS_GUIDE.md) · [`API.md`](API.md) · [`SECURITY.md`](SECURITY.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`CHANGELOG.md`](CHANGELOG.md) · [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) · [`LICENSE`](LICENSE)

---

## 🏗️ Self-built / air-gapped image
Build locally instead of pulling: `docker compose -f compose.yml -f compose.build.yml up -d --build`, or `docker buildx build --platform linux/amd64,linux/arm64 -t <registry>/skydock:<tag> --push .`. Publishing to GHCR is done by [`.github/workflows/publish-ghcr.yml`](.github/workflows/publish-ghcr.yml) on `main` and `vX.Y.Z` tags.
