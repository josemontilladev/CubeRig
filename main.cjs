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

app.on('before-quit', () => { if (engine) { try { engine.stdin.write('{"cmd":"quit"}' + NL); } catch (_) {} setTimeout(() => { try { engine?.kill(); } catch (_) {} }, 800); } });

function createWindow() {
  const win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 960, minHeight: 620,
    backgroundColor: '#0c1f20',
    title: 'CubeRig',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.cjs') },
  });
  win.loadURL('cuberig://app/index.html');
  mainWin = win;
  win.on('closed', () => { mainWin = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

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
