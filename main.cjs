// CubeRig: ventana de escritorio del editor. El editor habla con la pedalera por
// MIDI del navegador (Web MIDI con SysEx) y, en el modo portátil, usa su tarjeta de
// sonido USB (micrófono = entrada de guitarra). Solo se dan esos permisos.
// La app se sirve desde cuberig://app/ (origen seguro): así el motor NAM (WebAssembly
// en un AudioWorklet) puede cargar sus archivos, cosa que file:// no permite.
const { app, BrowserWindow, session, shell, protocol, net, ipcMain } = require('electron');
const { spawn } = require('child_process');
const readline = require('readline');
const path = require('path');
const { pathToFileURL } = require('url');
const { createRemote } = require('./remote.cjs');

const ALLOWED = new Set(['midi', 'midiSysex', 'media', 'speaker-selection']);
const ROOT = path.join(__dirname, 'src');

protocol.registerSchemesAsPrivileged([
  { scheme: 'cuberig', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

// ── Motor de audio nativo (bin/cuberig-engine.exe): se arranca al primer uso ──
let mainWin = null, engine = null;
const ENGINE = path.join(__dirname, 'bin', 'cuberig-engine.exe');
const toWin = (ev) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('engine:event', ev); };
function ensureEngine() {
  if (engine) return engine;
  try {
    engine = spawn(ENGINE, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  } catch (err) { toWin({ ev: 'error', where: 'spawn', message: err.message }); return null; }
  readline.createInterface({ input: engine.stdout }).on('line', (l) => { try { toWin(JSON.parse(l)); } catch (_) {} });
  engine.stderr.on('data', () => {});
  engine.on('error', (err) => toWin({ ev: 'error', where: 'spawn', message: 'No se pudo abrir el motor de audio: ' + err.message }));
  engine.on('exit', (code) => { engine = null; toWin({ ev: 'exit', code }); });
  return engine;
}
const NL = String.fromCharCode(10);
const write = (line) => { const e = ensureEngine(); if (e) e.stdin.write(line + NL); };
ipcMain.on('engine:send', (_e, msg) => { if (msg && typeof msg === 'object' && typeof msg.cmd === 'string') write(JSON.stringify(msg)); });
ipcMain.on('engine:nam', (_e, { slot, name, text }) => {
  if (!['amp', 'pedal'].includes(slot) || typeof text !== 'string') return;
  const t = text.trim();
  if (!t.startsWith('{') || !t.endsWith('}')) { toWin({ ev: 'nam', slot, ok: false, name, message: 'El archivo no es un modelo .nam' }); return; }
  write(`{"cmd":"nam","slot":${JSON.stringify(slot)},"name":${JSON.stringify(String(name || ''))},"model":${t.replace(/[\r\n]+/g, ' ')}}`);
});
// ── Control desde el móvil (red local) ──
let remote = null;
const getRemote = () => remote || (remote = createRemote({
  storeDir: app.getPath('userData'),
  onCommand: (cmd) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('remote:cmd', cmd); },
  onClients: (n) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('remote:clients', n); },
}));
ipcMain.handle('remote:start', async () => { try { return await getRemote().start(); } catch (err) { return { on: false, error: err.message }; } });
ipcMain.handle('remote:stop', () => { getRemote().stop(); return getRemote().info(); });
ipcMain.handle('remote:info', () => getRemote().info());
ipcMain.handle('remote:rotate', () => getRemote().rotateKey());
ipcMain.on('remote:state', (_e, st) => { if (remote && st && typeof st === 'object') remote.setState(st); });

// ── Biblioteca: modelos .nam e IR guardados como archivos (las escenas los usan por clave) ──
const fs = require('fs');
const crypto = require('crypto');
const libDir = () => { const d = path.join(app.getPath('userData'), 'library'); fs.mkdirSync(d, { recursive: true }); return d; };
const libFile = (kind, key) => (/^[a-f0-9]{16,64}$/.test(key) ? path.join(libDir(), key + (kind === 'ir' ? '.ir' : '.nam')) : null);
ipcMain.handle('lib:put', (_e, { kind, data }) => {
  if (!['nam', 'ir'].includes(kind) || typeof data !== 'string' || !data.length || data.length > 40e6) return null;
  if (kind === 'nam') { const t = data.trim(); if (!t.startsWith('{') || !t.endsWith('}')) return null; }
  const key = crypto.createHash('sha1').update(data).digest('hex').slice(0, 24);
  const f = libFile(kind, key);
  if (!fs.existsSync(f)) fs.writeFileSync(f, data);
  return key;
});
ipcMain.handle('lib:get', (_e, { kind, key }) => { const f = libFile(kind, String(key)); try { return f ? fs.readFileSync(f, 'utf8') : null; } catch (_) { return null; } });
ipcMain.handle('lib:has', (_e, { kind, key }) => { const f = libFile(kind, String(key)); return !!f && fs.existsSync(f); });
// Carga en el motor un modelo o IR de la biblioteca (sin pasar el archivo por la ventana).
ipcMain.on('engine:loadKey', (_e, { kind, slot, key, name, preload }) => {
  const f = libFile(kind, String(key)); if (!f) return;
  fs.readFile(f, 'utf8', (err, data) => {
    if (err) { toWin({ ev: kind === 'ir' ? 'ir' : 'nam', slot, key, ok: false, name, message: 'No está en la biblioteca' }); return; }
    if (kind === 'ir') write(JSON.stringify({ cmd: 'ir', key, name: String(name || ''), preload: !!preload, rate: 48000, samples: data }));
    else write(`{"cmd":"nam","slot":${JSON.stringify(slot === 'pedal' ? 'pedal' : 'amp')},"key":${JSON.stringify(key)},"preload":${preload ? 'true' : 'false'},"name":${JSON.stringify(String(name || ''))},"model":${data.trim().split(NL).join(' ').split(String.fromCharCode(13)).join(' ')}}`);
  });
});

app.on('before-quit', () => { if (engine) { try { engine.stdin.write('{"cmd":"quit"}' + NL); } catch (_) {} setTimeout(() => { try { engine?.kill(); } catch (_) {} }, 800); } });

function createWindow() {
  const win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 960, minHeight: 620,
    backgroundColor: '#0b0b0c',
    title: 'CubeRig',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    autoHideMenuBar: true,
    // Sin frenar temporizadores en segundo plano: los footswitches se vigilan aunque la ventana esté tapada o minimizada.
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, preload: path.join(__dirname, 'preload.cjs') },
  });
  win.loadURL('cuberig://app/index.html');
  mainWin = win;
  win.on('closed', () => { mainWin = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

if (process.platform === 'win32') app.setAppUserModelId('com.cuberig.app');   // icono propio en la barra de tareas
app.whenReady().then(() => {
  protocol.handle('cuberig', (req) => {
    const u = new URL(req.url);
    const file = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname)));
    if (u.host !== 'app' || !file.startsWith(ROOT + path.sep)) return new Response('No encontrado', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(ALLOWED.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => ALLOWED.has(perm));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
