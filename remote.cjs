// Control desde el móvil: un servidor pequeño en la red local. El móvil abre la página
// (escaneando el QR), recibe el estado en directo (Server-Sent Events) y manda órdenes
// por POST. Todo pide la clave de la URL; sin ella no se ve ni se cambia nada.
// Solo funciona mientras está encendido desde la app, y solo dentro de la misma wifi.
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const qrcode = require('qrcode-generator');

const MOBILE = path.join(__dirname, 'mobile');
const FILES = { '/': ['index.html', 'text/html; charset=utf-8'], '/mobile.js': ['mobile.js', 'text/javascript; charset=utf-8'], '/mobile.css': ['mobile.css', 'text/css; charset=utf-8'], '/icon.svg': ['icon.svg', 'image/svg+xml'] };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

// Direcciones IPv4 de la red local (wifi o cable), las privadas primero.
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (/^169\.254\./.test(a.address)) continue;                         // sin red (APIPA)
      const virt = /vethernet|virtualbox|vmware|hyper-v|wsl|docker|loopback|bluetooth/i.test(name);
      const priv = /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a.address);
      out.push({ address: a.address, name, score: (priv ? 2 : 0) + (virt ? -3 : 0) + (/wi-?fi|wlan|inal/i.test(name) ? 1 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

function createRemote({ storeDir, onCommand, onClients }) {
  let server = null, port = 0, state = null;
  const clients = new Set();
  const cfgFile = path.join(storeDir, 'remote.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}
  // La clave se guarda: el enlace que el móvil tenga en marcadores sigue valiendo.
  if (typeof cfg.key !== 'string' || cfg.key.length < 12) { cfg.key = crypto.randomBytes(12).toString('base64url'); try { fs.mkdirSync(storeDir, { recursive: true }); fs.writeFileSync(cfgFile, JSON.stringify(cfg)); } catch (_) {} }
  const keyOk = (u) => { const k = u.searchParams.get('k') || ''; const a = Buffer.from(k), b = Buffer.from(cfg.key); return a.length === b.length && crypto.timingSafeEqual(a, b); };

  const broadcast = (obj) => { const data = `data: ${JSON.stringify(obj)}\n\n`; for (const c of clients) { try { c.write(data); } catch (_) {} } };
  const tellCount = () => onClients(clients.size);

  function handle(req, res) {
    const u = new URL(req.url, 'http://x');
    const base = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
    if (req.method === 'GET' && FILES[u.pathname]) {
      if (u.pathname === '/' && !keyOk(u)) { res.writeHead(403, { ...base, 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Enlace no válido: vuelve a escanear el código QR de CubeRig.'); return; }
      const [file, type] = FILES[u.pathname];
      fs.readFile(path.join(MOBILE, file), (err, buf) => {
        if (err) { res.writeHead(404, base); res.end(); return; }
        res.writeHead(200, { ...base, 'Content-Type': type, 'Content-Security-Policy': CSP }); res.end(buf);
      });
      return;
    }
    if (u.pathname === '/api/events' && req.method === 'GET') {
      if (!keyOk(u)) { res.writeHead(403, base); res.end(); return; }
      res.writeHead(200, { ...base, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      res.write('retry: 1500\n\n');
      if (state) res.write(`data: ${JSON.stringify(state)}\n\n`);
      clients.add(res); tellCount();
      req.on('close', () => { clients.delete(res); tellCount(); });
      return;
    }
    if (u.pathname === '/api/cmd' && req.method === 'POST') {
      if (!keyOk(u)) { res.writeHead(403, base); res.end(); return; }
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 16384) req.destroy(); });
      req.on('end', () => {
        let cmd = null; try { cmd = JSON.parse(body); } catch (_) {}
        if (!cmd || typeof cmd !== 'object' || typeof cmd.t !== 'string') { res.writeHead(400, base); res.end(); return; }
        onCommand(cmd);
        res.writeHead(204, base); res.end();
      });
      return;
    }
    res.writeHead(404, base); res.end();
  }

  // Mantiene viva la conexión (algunos móviles la cortan si no pasa nada).
  setInterval(() => { for (const c of clients) { try { c.write(': ping\n\n'); } catch (_) {} } }, 15000).unref();

  async function start() {
    if (!server) {
      const tryPort = (p) => new Promise((ok, ko) => {
        const s = http.createServer(handle);
        s.once('error', ko);
        s.listen(p, '0.0.0.0', () => ok(s));
      });
      for (const p of [cfg.port || 8377, 8377, 8378, 8379, 8380, 8391, 0]) {
        try { server = await tryPort(p); port = server.address().port; break; } catch (_) {}
      }
      if (!server) throw new Error('No se pudo abrir ningún puerto');
      if (cfg.port !== port) { cfg.port = port; try { fs.writeFileSync(cfgFile, JSON.stringify(cfg)); } catch (_) {} }
    }
    return info();
  }
  function stop() {
    for (const c of clients) { try { c.end(); } catch (_) {} }
    clients.clear(); tellCount();
    if (server) { server.close(); server = null; }
  }
  function info() {
    const addrs = lanAddresses();
    const urls = addrs.map((a) => ({ url: `http://${a.address}:${port}/?k=${cfg.key}`, name: a.name }));
    const main = urls[0]?.url || '';
    let svg = '';
    if (main) { const q = qrcode(0, 'M'); q.addData(main); q.make(); svg = q.createSvgTag({ cellSize: 4, margin: 3, scalable: true }); }
    return { on: !!server, port, url: main, urls, svg, clients: clients.size };
  }
  function setState(s) { state = s; if (clients.size) broadcast(s); }
  function rotateKey() {
    cfg.key = crypto.randomBytes(12).toString('base64url');
    try { fs.writeFileSync(cfgFile, JSON.stringify(cfg)); } catch (_) {}
    for (const c of clients) { try { c.end(); } catch (_) {} }
    clients.clear(); tellCount();
    return info();
  }
  return { start, stop, info, setState, rotateKey, isOn: () => !!server };
}

module.exports = { createRemote };
