// CubeRig: ventana de escritorio del editor. El editor habla con la pedalera por
// MIDI del navegador (Web MIDI con SysEx) y, en el modo portátil, usa su tarjeta de
// sonido USB (micrófono = entrada de guitarra). Solo se dan esos permisos.
// La app se sirve desde cuberig://app/ (origen seguro): así el motor NAM (WebAssembly
// en un AudioWorklet) puede cargar sus archivos, cosa que file:// no permite.
const { app, BrowserWindow, session, shell, protocol, net } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

const ALLOWED = new Set(['midi', 'midiSysex', 'media', 'speaker-selection']);
const ROOT = path.join(__dirname, 'src');

protocol.registerSchemesAsPrivileged([
  { scheme: 'cuberig', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

function createWindow() {
  const win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 960, minHeight: 620,
    backgroundColor: '#0c1f20',
    title: 'CubeRig',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.loadURL('cuberig://app/index.html');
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
