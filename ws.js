'use strict';
// Minimal RFC 6455 broadcast-only WebSocket hub (server -> client text frames). Zero dependencies.
const crypto = require('crypto');
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', MAX_CLIENTS = 32;
module.exports = function hub({ allowOrigin }) {
  const clients = new Set();
  const frame = (op, payload) => {
    const n = payload.length, h = n < 126 ? Buffer.from([0x80 | op, n]) : Buffer.from([0x80 | op, 126, n >> 8, n & 255]);
    return Buffer.concat([h, payload]);
  };
  function upgrade(req, socket) {
    const key = req.headers['sec-websocket-key'];
    if (req.headers.upgrade?.toLowerCase() !== 'websocket' || !key || req.headers['sec-websocket-version'] !== '13') return socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    if (!allowOrigin(req)) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    if (clients.size >= MAX_CLIENTS) return socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.setNoDelay(true); socket.setKeepAlive(true, 30000); clients.add(socket);
    const drop = () => { clients.delete(socket); socket.destroy(); };
    socket.on('error', drop); socket.on('close', () => clients.delete(socket));
    socket.on('data', d => {                       // only control frames matter: answer ping, honour close, drop anything else large
      if (d.length > 1024) return drop();
      const op = d[0] & 15;
      if (op === 8) { try { socket.end(frame(8, Buffer.alloc(0))); } catch {} clients.delete(socket); }
      else if (op === 9) { const len = d[1] & 127; if (len < 126 && (d[1] & 128) && d.length >= 6 + len) { const m = d.subarray(2, 6), p = Buffer.from(d.subarray(6, 6 + len)); for (let i = 0; i < len; i++) p[i] ^= m[i & 3]; socket.write(frame(10, p)); } }
    });
  }
  function broadcast(obj) {
    const f = frame(1, Buffer.from(JSON.stringify(obj)));
    for (const c of clients) { try { c.write(f); } catch { clients.delete(c); } }
  }
  return { upgrade, broadcast, size: () => clients.size };
};
