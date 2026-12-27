const fs = require('fs'), path = require('path'), assert = require('assert');
const pub = path.join(__dirname, '..', 'public');
const m = JSON.parse(fs.readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8'));
assert.strictEqual(m.name, 'SkyDock'); assert.strictEqual(m.short_name, 'SkyDock'); assert.strictEqual(m.display, 'standalone'); assert.strictEqual(m.start_url, '/');
assert(/^#[0-9a-f]{6}$/i.test(m.theme_color) && /^#[0-9a-f]{6}$/i.test(m.background_color));
for (const sz of ['192x192', '512x512']) assert(m.icons.some(i => i.sizes === sz && i.type === 'image/png'), 'icon ' + sz);
for (const i of m.icons) { const b = fs.readFileSync(path.join(pub, i.src)); assert.strictEqual(b.slice(1, 4).toString(), 'PNG'); const [w, h] = i.sizes.split('x').map(Number); assert.strictEqual(b.readUInt32BE(16), w); assert.strictEqual(b.readUInt32BE(20), h); }
const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
for (const re of [/rel="manifest" href="manifest\.webmanifest"/, /name="theme-color"/, /name="mobile-web-app-capable"/, /name="apple-mobile-web-app-capable"/, /name="apple-mobile-web-app-status-bar-style"/, /rel="apple-touch-icon"/]) assert(re.test(html), String(re));
assert(/'\.webmanifest': 'application\/manifest\+json'/.test(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8')), 'server serves manifest MIME');
assert(!/caches\.|respondWith/.test(fs.readFileSync(path.join(pub, 'sw.js'), 'utf8').replace(/\/\/.*$/gm, '')), 'service worker must not cache');
console.log('pwa ok');
