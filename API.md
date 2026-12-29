# SkyDock API contract v1

Implemented by `server.js` (reference mock) and the in-browser mock; the Pico W firmware must expose the same endpoints.
JSON in/out, UTF-8, `Content-Type: application/json`. Max request body 4 KiB.

## Auth (optional API key)
* **Off until a key is configured** (existing deployments and the current Pico firmware keep working unchanged). Turn it on by setting `SKYDOCK_API_KEY` (>=16 chars, server env) or with *Settings -> API authentication -> Enable + generate key* (stored server-side as a SHA-256 hash in `data/auth.json`, 0600; shown once). `API_AUTH_ENABLED=0` is an explicit opt-out for local LAN testing; `API_AUTH_ENABLED=1` without a key refuses to start.
* When on, every `/api/*` route and the `/ws` handshake needs `Authorization: Bearer <key>` **or** `X-API-Key: <key>` (constant-time compare), or the HttpOnly `skydock_session` cookie issued by `POST /api/auth/login {"key":...}` (browser UI). Keys in URLs are never accepted. Missing/wrong key -> `401` (`WWW-Authenticate: Bearer`); 10 wrong keys/minute/address -> `429` (valid keys are never throttled).
* Always open: `GET /api/health` (adds `auth_required`), `GET /api/auth/status`, `POST /api/auth/login`, `POST /api/auth/logout`, and the static UI (contains no secrets).
* Settings API (auth required once enabled): `GET /api/settings`, `POST /api/settings/auth {"action":"enable|rotate|disable"}` (returns `key` once; refused with 409 when the key comes from env), `POST /api/settings/frontend {"public_url":"https://..."}`.
* Origins: with auth on, a request whose `Origin` is neither same-host nor listed in `ALLOWED_ORIGINS` (comma-separated, full origins) gets `403`, and CORS replies reflect only a trusted origin (never `*`). With auth off the legacy `Access-Control-Allow-Origin: *` stays. The Pico sends no Origin.
* Never use the key over plain `http://` on a shared network (it is sent unencrypted); the UI warns about this. Direct access `http://<server-ip>:<port>` works with no reverse proxy or custom CA (`HOST=0.0.0.0`, `PORT`).
* Slot changes are pushed to browsers over `/ws` as `{type:'slots',slots}`. Input sanitisation (ids, sizes, extensions, zip-slip) is unchanged.
* CORS preflight: `OPTIONS` -> 204 with `Access-Control-Allow-Headers: Content-Type, Authorization, X-API-Key`.
* Pico must be reached over plain `http://` (UI served over http too; an https UI cannot call http, a mixed-content block).
* Configure a Pico W with `scripts/configure-picow.py` (validated config bundle; see `--help`).

## Identifiers
* `figureId`/`bottomId`: `^[a-z0-9][a-z0-9_-]{0,63}$`. Anything else → `400`. Never build a file path from client text: map the id to a dump file via lookup in the library table (or `<dumpdir>/<id>.bin` only after the regex passes and the file is confirmed inside `<dumpdir>`).
* Slots: `p1`, `p2` (Skylander-type: skylander, giant, swapforce, trapmaster, supercharger, sensei), `vehicle`, `trap`, `item`. Unknown slot → `404`; figure category not accepted by slot → `409`.

## Figure object
`{"id","name","element","category","level","gold","half"?:"top|bottom","copy"?:true,"sourceId"?}`
elements: magic tech water fire earth air life undead light dark.
categories: skylander giant swapforce trapmaster supercharger sensei vehicle trap item.

## Slot object (null when empty)
`{"figureId","bottomId":null|string,"name","element","category","level","gold"}`

## Endpoints
The **Auth** column marks routes that need the API key **when API auth is enabled**. Auth is OFF by default, in which case no route needs a key (same-origin / no-Origin rules still apply to state-changing routes).

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| GET | `/api/health` | no | | `{"ok":true,"mode":"pico|mock-server","version":1,"capabilities":["slots","library","swapforce","copies"]}` |
| GET | `/api/slots` | no | | `{"slots":{"p1":Slot|null,"p2":...,"vehicle":...,"trap":...,"item":...}}` |
| POST | `/api/slots/:slot` | **yes** | `{"figureId"}`; swap force: `{"figureId":<top>,"bottomId":<bottom>}` | `200 {"slot","figure":Slot}`; 400 bad id/swapforce halves; 409 wrong slot type |
| DELETE | `/api/slots/:slot` | **yes** | | `200 {"slot","figure":null}` |
| POST | `/api/clear` | **yes** | `{}` | `200 {"slots":{...all null}}` |
| GET | `/api/library?q=&element=&category=` | no | | `{"figures":[Figure]}` (filters optional; UI filters locally too) |
| POST | `/api/library/:id/copy` | **yes** | `{}` | `201 {"figure":Figure}` new editable copy `<id>-copyN` (optional capability `copies`) |
| PATCH | `/api/library/:id` | **yes** | `{"level"?:1-20,"gold"?:0-99999,"name"?}`; originals additionally need `"confirmOriginal":"<id>"` | `200 {"figure"}`; originals without confirmation → `409` |
| DELETE | `/api/library/:id` | **yes** | | copies only; `200 {"deleted":id}`, else 404 |

## Dump endpoints (server only; all `/api/dumps*` routes require the API key when auth is enabled; same-origin/no-Origin only)
| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/dumps?name=<filename>` | raw bytes (`application/octet-stream`), max 16 MiB (zip) / 16 KB (single dump) | `{"results":[{"name","status":"stored|duplicate|rejected","reason"?,"matched"?,"figureId"?}],"counts":{total,matched,unmatched}}` |
| GET | `/api/dumps` | | `{"total","matched","unmatched"}` (no listing) |
| GET | `/api/dumps/<id>` | | raw dump bytes; `<id>` = 32-hex dump id or a `figureId` (first matching dump). For the Pico W client. |
| GET | `/api/portal/state` | | `{"ok","version","slots":{...},"dumps"?:counts}`; `dumps` counts always included |
Rules: extensions `.bin .dump .sky .nfc .zip`; names containing `..`, absolute or drive paths, control chars are rejected; client names are never used as file names (stored as `<sha256[:32]>.bin|.nfc`, mode 0600). Raw dumps must be 1024 bytes with a valid block-0 BCC; `.nfc` must be a Flipper NFC text file; max 16 KB each. Zips: no encryption/zip64, max 2000 entries, 16 KB per entry (inflate-bounded), directories and dotfiles skipped. Store cap 5000. Matching is by file-name stem vs figure id / name slug.
Access control: none at the app layer (owner decision); isolation is by VLAN/firewall. Upload safety: filename sanitising + zip-slip rejection, extension allowlist, 16 KB per dump / 16 MB per zip.

Errors: `{"error":"message"}` with 400/401/404/409/413/500. Writes to the figure/slot state are atomic from the client's view; firmware swaps the emulated tag when a slot changes.
Firmware minimum for a first bring-up: `health`, `slots` (GET/POST/DELETE), `clear`, `library` (GET). Without `copies` in `capabilities` the UI still works; the Collection editor will show errors.

## Quick test
```

curl -s localhost:8787/api/slots
curl -s -X POST -H 'Content-Type: application/json' -d '{"figureId":"spyro"}' localhost:8787/api/slots/p1
```

## Profiles / save slots (ref, server only)
**No token required** (owner decision: trusted LAN open, isolate untrusted networks at the firewall). Requests carrying a cross-site `Origin` header are refused (403) as CSRF protection; the Pico sends no Origin. State lives in `profiles/` (`index.json`, `slot_NN/<figureId>.bin`), never in `dumps/` or `assets/manifest.json`. Slot = integer 1-50.
| Method | Path | Notes |
|---|---|---|
| GET | `/api/profiles` | `{active_slot, rev, slots:[50 summaries], overlay}` |
| GET | `/api/profiles/:slot` | summary + per-figure `figures{level,xp,gold,has_modified_dump,updated_at}` |
| POST | `/api/profiles/:slot/save` | `{name?, confirm?, auto_save?}`; occupied slot needs `confirm:true` (else 409 `needs_confirm`). Snapshots the active profile + current portal loadout into the slot and makes it active |
| POST | `/api/profiles/:slot/load` | activates, restores saved loadout, WS `profile.active` |
| PATCH | `/api/profiles/:slot` | `{name?, auto_save?}` |
| DELETE | `/api/profiles/:slot` | clear to empty, deletes its `.bin` files |
| POST | `/api/profiles/:slot/reset` | fresh Lv 1 / 0 gold baseline, deletes `.bin` overrides |
| POST | `/api/portal/sync/:figure_id` | Pico W write intercept: raw 1024 B (`application/octet-stream`) or `{"data":"<base64>"}`. Exactly 1024 bytes else 400; unknown figure 404. Saved only when the active slot has `auto_save`; otherwise `{saved:false,reason}`. Parses XP/gold (blocks 0x08/0x24, AES-128-ECB, MD5 key) and broadcasts WS `figure.update` |
| GET | `/api/portal/config` | `{ok, active_slot, active_name, auto_save, rev, server_time}` |
| WS | `/ws` | server push: `figure.update`, `profile.active`, `profile.changed` |
`GET /api/dumps/<figureId>` (**no token**; same no-Origin rule as above) serves the active profile's modified dump when one exists (`X-Dump-Source: profile`), else the master dump. Parser caveat: XP/gold offsets and area selection (sequence byte) are best effort and the tag CRC16 is checked on import; the level is derived from XP (levels 1-10 exact, 11-20 approximate).

## Creation Crystals
Blank `*-creation-crystal` dumps are templates: a `POST /api/portal/sync/:templateId` while a template (no saved crystal bound) is on the portal CLONES it to `profiles/slot_NN/crystals/<uuid>.bin`, never writes `dumps/`. The portal then tracks `slots.item.crystalId`; later syncs update that file in place. `GET /api/dumps/:templateId` serves the bound crystal's `.bin` (`X-Dump-Source: crystal`). Sync response adds `crystal:true, crystal_id, crystal_created, name`.
- `GET /api/crystal-templates` -> `{elements:{fire:[{id,name,legendary}],...}}` (only templates with a dump)
- `GET /api/profiles/:slot/crystals` -> `{slot,is_active,crystals:[{id,template_id,element,name,custom_name,name_source,favorite,level,xp,gold,created_at,updated_at,last_played_at}]}`
- `PATCH /api/profiles/:slot/crystals/:id` body `{name?|null, favorite?, delete?:true}` (`DELETE` verb also works)
- `POST /api/profiles/:slot/crystals/:id/load` (active profile only) / `.../duplicate`
- WS: `crystal.created|update|changed|deleted` `{slot, crystal|crystal_id, rev}`; `slots` carries `crystalId`.

### Trap Team traps (TRAPS tab)
A trap crystal (`category: trap`) on the TRAP slot is decoded for the villain it holds: the newest valid save area's first data block starts with the villain id (u16le, 0 = empty); ids 1..46 map to a static name table. A factory-fresh trap (noise in both save areas) reports `trap_state: "fresh"` and no villain.
`POST /api/portal/sync/:trapId` while a trap template is on the TRAP slot (no saved trap bound) CLONES it to `profiles/slot_NN/traps/<uuid>.bin`; later writes update that record in place (a lost binding re-uses the record with the same template, tag UID and villain, so auto-save never duplicates). Master dumps are never written.
Write guard: a trap write is refused with `200 {saved:false, reason}` (the firmware drops its dirty flag and keeps its own image) when blocks 0-1 differ from the stored trap, when no valid save area would remain (torn write), or when the save-area sequence goes backwards.
- `GET /api/trap-templates` -> `{elements:{life:[{id,name,villain:{id,name}|null,trap_state}],...}}` (only traps with a dump)
- `GET /api/profiles/:slot/traps` -> `{slot,is_active,traps:[{id,template_id,element,name,custom_name,favorite,villain_id,villain,trap_state,created_at,updated_at,last_played_at}]}`
- `PATCH /api/profiles/:slot/traps/:id` body `{name?|null, favorite?, delete?:true}` (`DELETE` verb also works); `POST .../:id/load` (active profile only) / `.../duplicate`
- `/api/slots` trap entry carries `trapId`, `villain:{id,name}|null`, `trap_state`. WS: `trap.created|update|changed|deleted` `{slot, trap|trap_id, rev}`; capability `traps`.
- Name: custom > nickname parsed from the dump (best-effort, UNVERIFIED offsets: blocks 0x0A+0x0C / 0x26+0x28 UTF-16LE) > `<Element> Imaginator #N` (per profile+element).

## Team presets, per profile
Stored in `profiles/slot_NN/presets.json` (same-origin/no-Origin only, like the other `/api/profiles` routes). Max 30 per profile; names `[letters digits space ()'.&/_-]{1,40}`.
- `GET /api/profiles/:slot/presets` -> `{slot,is_active,max,presets:[{id,name,created_at,slots}]}`
- `POST /api/profiles/:slot/presets {name[,slots]}` -> 201 `{preset,replaced}`; saves the live portal unless `slots` is given; same name replaces; profile must be active.
- `POST /api/profiles/:slot/presets/:id/load` -> loads all slots at once; unavailable/placeholder figures are skipped and listed in `skipped`.
- `DELETE /api/profiles/:slot/presets/:id`
`public/figure-meta.json` (built by `tools/build-figure-meta.py`): per figure `gen` (0 = all games, 1-6), `zone` (Swap Force movement), `tm` (Trap Master).

## Pico W provisioning (picow-dynamic)

The Pico sends `X-SkyDock-Device: picow`, `X-SkyDock-Fw`, `X-SkyDock-Key: <8-hex fingerprint | ->`, optional `X-SkyDock-Pair: 1` and, when it holds a key, `X-API-Key`.

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/picow/status` | key/session | `{online,state(offline\|connected\|synced\|unpaired),fw,ip,auth_configured,fingerprint,pairing_mode,pending,last_push}`; also in `GET /api/settings` and pushed as WS `{type:"picow"}`. Never contains a key. |
| `POST /api/picow/provision` | eligibility check inside (valid key, unpaired device, or `X-SkyDock-Pair: 1`) | Single-use claim of a staged command: `{pending,action:"set"\|"clear",verified,key?}`. |
| `POST /api/picow/log` | key/session/device token, same-origin | Pico W uploads its recent events: first line `#c <counters>`, then `<seq> <ms> <tag>: <text>` lines (≤ 2 KB). Sanitised and scrubbed; returns `{ok,lines}`. |
| `GET /api/picow/logs?since=<id>&n=<count>` | key/session (not the device token), same-origin | Diagnostics log: `{last_id,cap,counters,counters_at,entries:[{id,t,src,tag,lvl,l}]}` (server requests and Pico events, max 800, RAM only). |
| `POST /api/picow/logs/clear` | key/session (not the device token), same-origin | Empties the log. |
| `POST /api/picow/ack` | new key (set) / claim IP (clear) | Device confirms it saved; settles the pending push. |
| `POST /api/settings/auth` `{action:enable\|rotate\|disable}` | key/session | Response adds `picow:{delivered,acked,reason,status}`; `reason` ∈ `offline`, `needs-reset`, `not-claimed`, `no-ack`, `auth-off`. The server commits the key after the push resolves (≤12 s). |
