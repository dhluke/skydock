# Security policy

## Intended deployment
SkyDock is for a **trusted home LAN** (ideally a dedicated VLAN). It is not hardened for the public internet: do not port-forward it. Put an HTTPS reverse proxy in front for browsers if you need transport security, and use firewall rules to limit which hosts may reach `PORT`.

## Controls in the code
* **API auth is opt-in** (default OFF). When on, `Authorization: Bearer <key>` or `X-API-Key`; keys are compared in constant time, stored only as a SHA-256 hash in `data/auth.json` (mode 0600), and never logged. Failed attempts are rate-limited.
* **Cross-origin protection:** state-changing and profile/dump routes refuse cross-site `Origin` headers; WebSocket upgrades check the origin.
* **Uploads:** size caps, magic-byte validation, decompression-bomb limits (pixel and inflated-size), zip-slip/path-traversal rejection, no zip64/encrypted archives, server-generated file names (client names never reach the filesystem), EXIF/metadata stripped from images.
* **Art overrides are non-destructive:** uploads write only under `data/art/`; base `assets/` is read-only.
* **Container example** runs read-only, `cap_drop: ALL`, `no-new-privileges`, non-root.
* **Secrets:** `.env`, `data/`, `dumps/`, `profiles/` and `picow-config.json` are git-ignored. `scripts/configure-picow.py` writes secrets with mode 0600 and prints them as `[REDACTED]`.

## Known trade-offs
* **Plain HTTP to the Pico W.** The Pico W firmware has no TLS, so the API key (when auth is on) and every request are visible to anyone who can sniff that network segment. Use a trusted VLAN/SSID. Dump and profile routes require the key when auth is enabled and are same-origin/no-Origin only.
* The SkyDock-Setup access point is **open by default** for 10 minutes after boot (build with `-DSKYDOCK_AP_PSK=...` for WPA2). Pair in a place you trust.
* Prebuilt `.uf2` firmware is distributed only as release assets; verify SHA-256 against `CHANGELOG.md` or build your own.

## Reporting a vulnerability
Please use GitHub's **private vulnerability reporting** (Security tab) on this repository. Do not open public issues for vulnerabilities, and never include real keys, Wi-Fi passwords or dumps in a report.
