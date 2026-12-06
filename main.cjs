// CubeRig: ventana de escritorio del editor. El editor habla con la pedalera por
// MIDI del navegador (Web MIDI con SysEx), así que aquí solo se da ese permiso.
const { app, BrowserWindow, session, shell } = require('electron');
const path = require('path');

const ALLOWED = new Set(['midi', 'midiSysex']);

function createWindow() {
  const win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 960, minHeight: 620,
    backgroundColor: '#0c1f20',
    title: 'CubeRig',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(ALLOWED.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => ALLOWED.has(perm));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
