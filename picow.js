'use strict';
// Pico W live status + pairing / key-push state machine. Zero dependencies.
//
// Transport (pull model, so it works across VLAN/NAT with no inbound path to the Pico):
//   1. The Pico identifies itself on every request it already makes (X-SkyDock-Device/-Fw/-Key/-Pair headers). touch() records it.
//   2. When Settings stages a key (enable / rotate) or a clear (disable), the next response to an *eligible* Pico carries
//      `X-SkyDock-Cmd: provision`. The Pico then POSTs /api/picow/provision and receives the command exactly once.
//   3. The Pico saves it and POSTs /api/picow/ack. For a key, the ack must be authenticated with the NEW key (hash compared with
//      timingSafeEqual), so an ack proves the device really stored it. Only then does the caller commit the key server-side.
// The raw key exists only in memory for the lifetime of one pending operation and is handed out once; it is never logged,
// never broadcast over WebSocket, never returned by status.
const crypto = require('crypto');

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const FP_RE = /^[0-9a-f]{8}$/;
const clean = (v, n) => String(v || '').replace(/[^\x20-\x7e]/g, '').slice(0, n);
const addr = req => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');

module.exports = function init({ auth, onChange = () => {}, now = Date.now, ackTimeoutMs = 12000, onlineMs = 15000, version = 1 }) {
  let dev = null;               // last seen device
  let pending = null;           // { action, key, hash, created, claimed, claimIp, acked, resolve, timer }
  let last = null;              // outcome of the last push, for the UI
  let lastSig = '';

  const online = () => !!dev && now() - dev.seen < onlineMs;

  // Eligibility = may the Pico accept a pushed key/clear right now? (mirrors the firmware rules)
  //   1. device holds no key (one-time pairing window), or
  //   2. device is in explicit pairing/reset mode (BOOTSEL held), or
  //   3. device just authenticated with a valid *current* key (rotation / disable).
  function eligibility() {
    if (!online()) return { ok: false, reason: 'offline' };
    if (!dev.fp) return { ok: true, why: 'unpaired' };
    if (dev.pairing) return { ok: true, why: 'pairing-mode' };
    if (auth.enabled() && (dev.how === 'key' || dev.how === 'device')) return { ok: true, why: 'current-key' };
    return { ok: false, reason: 'needs-reset' };   // device holds a key the server does not accept: hold BOOTSEL ~3 s or use USB
  }

  function view() {
    const on = online(), a = auth.status(), has = !!(dev && dev.fp);
    let state = 'offline';
    if (on) state = a.enabled ? (has && (dev.fp === a.device_fingerprint || (!a.device_token && dev.fp === a.fingerprint)) ? 'synced' : 'unpaired') : 'connected';   // v1.0.1: the device token is what the Pico holds; before migration it still holds the admin key
    return {
      online: on, state, fw: dev ? dev.fw : null, ip: dev ? dev.ip : null, last_seen: dev ? new Date(dev.seen).toISOString() : null,
      auth_configured: has, fingerprint: has ? dev.fp : null, pairing_mode: !!(dev && dev.pairing),
      pending: pending ? { action: pending.action, claimed: pending.claimed } : null, last_push: last,
    };
  }
  const emit = () => { const v = view(), sig = JSON.stringify([v.online, v.state, v.fw, v.ip, v.auth_configured, v.fingerprint, v.pairing_mode, !!v.pending, v.last_push]); if (sig !== lastSig) { lastSig = sig; onChange(v); } };

  // Record a request from a Pico. `how` is auth.check(req): 'open' | 'key' | 'session' | null (null = it failed auth).
  function touch(req, how) {
    if (String(req.headers['x-skydock-device'] || '') !== 'picow') return false;
    const fp = String(req.headers['x-skydock-key'] || '').toLowerCase();
    // SecOps F-5: while a key-authenticated device is online, an unauthenticated request from another address must not replace it (no spoofing, no claiming a rotating key)
    if (auth.enabled() && !how && dev && (dev.how === 'key' || dev.how === 'device') && online() && dev.ip !== addr(req)) return false;
    dev = { seen: now(), ip: addr(req), fw: clean(req.headers['x-skydock-fw'], 24) || null, fp: FP_RE.test(fp) ? fp : null,
      pairing: req.headers['x-skydock-pair'] === '1', how };
    emit(); return true;
  }

  // Should this response carry the provision hint? Only to a Pico that is authorised for this request and eligible.
  // A Pico in explicit pairing mode (BOOTSEL, header X-SkyDock-Pair: 1) may hold a stale key the server rejects, so it is allowed
  // without a valid credential. Risk accepted: the pending key is exposed only while an admin-initiated push is open (<= ackTimeoutMs),
  // on a network where the same plain-HTTP traffic is already observable; see README.
  function advertise(req, how) {
    if (!pending || pending.claimed || String(req.headers['x-skydock-device'] || '') !== 'picow') return false;
    if (!how && req.headers['x-skydock-pair'] !== '1') return false;
    if (pending.why === 'current-key' && how !== 'key' && how !== 'device') return false;   // SecOps F-5: an authenticated rotation/disable is delivered only to a request carrying the current key
    return eligibility().ok;
  }

  // Stage a push and wait for the device ack. Always resolves: { delivered, acked, reason }.
  function push(action, key) {
    if (action !== 'set' && action !== 'clear') throw Object.assign(new Error('bad action'), { code: 400 });
    if (pending) throw Object.assign(new Error('a Pico W update is already in progress; try again in a few seconds'), { code: 409 });
    const el = eligibility();
    if (!el.ok) { last = { action, delivered: false, acked: false, reason: el.reason, at: new Date(now()).toISOString() }; emit(); return Promise.resolve({ delivered: false, acked: false, reason: el.reason }); }
    return new Promise(resolve => {
      const p = pending = { action, key: action === 'set' ? key : null, hash: action === 'set' ? sha(key) : null, created: now(), claimed: false, claimIp: null, acked: false, why: el.why };
      const done = (acked, reason) => {
        clearTimeout(p.timer); if (pending === p) pending = null;
        last = { action, delivered: p.claimed, acked, reason: reason || null, at: new Date(now()).toISOString() };
        p.key = null; emit(); resolve({ delivered: p.claimed, acked, reason: reason || null });
      };
      p.finish = done;
      p.timer = setTimeout(() => done(false, p.claimed ? 'no-ack' : 'not-claimed'), ackTimeoutMs);
      if (p.timer.unref) p.timer.unref();
      emit();
    });
  }

  // POST /api/picow/provision: hand the pending command to the Pico exactly once.
  function claim(req, how) {
    if (!pending || pending.claimed) return { pending: false };
    if (!touch(req, how) || !advertise(req, how)) return { pending: false };
    pending.claimed = true; pending.claimIp = addr(req);
    const out = { pending: true, action: pending.action, verified: how === 'key' || how === 'device' };   // `verified`: this request carried a valid current key
    if (pending.action === 'set') out.key = pending.key;
    pending.key = null;                                  // single use
    emit(); return out;
  }

  // POST /api/picow/ack (handled before the normal auth gate). Returns true when it settles the pending operation.
  function ack(req, presentedKey) {
    const p = pending; if (!p || !p.claimed || addr(req) !== p.claimIp) return false;
    if (p.action === 'set') {
      if (typeof presentedKey !== 'string' || !presentedKey) return false;
      const h = sha(presentedKey); if (h.length !== p.hash.length || !crypto.timingSafeEqual(h, p.hash)) return false;
    } else if (auth.enabled() && presentedKey && !auth.keyOk(presentedKey) && !auth.deviceOk(presentedKey)) return false;
    p.finish(true); return true;
  }

  const sweep = setInterval(emit, 5000); if (sweep.unref) sweep.unref();     // flips online -> offline on silence
  return { touch, advertise, push, claim, ack, view, eligibility, online, _state: () => ({ dev, pending }) };
};
