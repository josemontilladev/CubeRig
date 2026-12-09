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
const fs = require('fs');
const { createRemote } = require('./remote.cjs');

const ALLOWED = new Set(['midi', 'midiSysex', 'media', 'speaker-selection']);
const ROOT = path.join(__dirname, 'src');

protocol.registerSchemesAsPrivileged([
  { scheme: 'cuberig', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

// ── Motor de audio nativo (bin/cuberig-engine.exe): se arranca al primer uso ──
let mainWin = null, engine = null;
// Instalada, el motor va fuera del paquete (app.asar.unpacked): un .exe no se puede lanzar desde dentro.
const ENGINE = path.join(__dirname, 'bin', 'cuberig-engine.exe').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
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
const crypto = require('crypto');
const libDir = () => { const d = path.join(app.getPath('userData'), 'library'); fs.mkdirSync(d, { recursive: true }); return d; };
const libFile = (kind, key) => (/^[a-f0-9]{16,64}$/.test(key) ? path.join(libDir(), key + (kind === 'ir' ? '.ir' : '.nam')) : null);
// Índice de la biblioteca (nombre, tipo, fecha) para elegir lo descargado sin buscar archivos.
const libIndexFile = () => path.join(libDir(), 'index.json');
const libIndex = () => { try { return JSON.parse(fs.readFileSync(libIndexFile(), 'utf8')); } catch (_) { return []; } };
function libAdd(entry) {
  const all = libIndex(), old = all.find((x) => x.key === entry.key && x.kind === entry.kind);
  const list = all.filter((x) => x !== old);
  list.unshift({ ...entry, ...(old?.star ? { star: true } : {}), date: Date.now() });
  fs.writeFileSync(libIndexFile(), JSON.stringify(list.slice(0, 2000)));
}
// Datos del modelo para la biblioteca: tipo de equipo, tipo de sonido, equipo capturado y autor.
function namInfo(j) {
  const m = j.metadata || j.config?.submodels?.[0]?.model?.metadata || {};
  return { gearType: m.gear_type || '', tone: m.tone_type || '', gear: [m.gear_make, m.gear_model].filter(Boolean).join(' ').slice(0, 80), author: String(m.modeled_by || '').slice(0, 60) };
}
function libPutData(kind, data, name) {
  if (!['nam', 'ir'].includes(kind) || typeof data !== 'string' || !data.length || data.length > 40e6) return null;
  let info = { gearType: '' };
  if (kind === 'nam') {
    const t = data.trim(); if (!t.startsWith('{') || !t.endsWith('}')) return null;
    try { info = namInfo(JSON.parse(t)); } catch (_) { return null; }
  }
  const key = crypto.createHash('sha1').update(data).digest('hex').slice(0, 24);
  const f = libFile(kind, key);
  if (!fs.existsSync(f)) fs.writeFileSync(f, data);
  if (name) libAdd({ key, kind, name: String(name).slice(0, 160), ...info });
  return key;
}
ipcMain.handle('lib:put', (_e, { kind, data, name }) => libPutData(kind, data, name));
// Las entradas viejas no traían tipo de sonido ni autor: se completan una vez leyendo el modelo.
ipcMain.handle('lib:list', () => {
  const list = libIndex(); let changed = false;
  for (const x of list) {
    if (x.kind !== 'nam' || x.tone !== undefined) continue;
    try { Object.assign(x, namInfo(JSON.parse(fs.readFileSync(libFile('nam', x.key), 'utf8')))); } catch (_) { x.tone = ''; }
    changed = true;
  }
  if (changed) try { fs.writeFileSync(libIndexFile(), JSON.stringify(list)); } catch (_) {}
  return list;
});
// Favoritos de la biblioteca (estrella).
ipcMain.handle('lib:star', (_e, { kind, key, on }) => {
  const list = libIndex(); const x = list.find((y) => y.key === key && y.kind === kind); if (!x) return false;
  x.star = !!on; fs.writeFileSync(libIndexFile(), JSON.stringify(list)); return true;
});
// Apunta en el índice lo que ya estaba en la biblioteca (modelos usados antes de existir el índice).
ipcMain.handle('lib:note', (_e, items) => {
  if (!Array.isArray(items)) return false;
  const list = libIndex(); let changed = false;
  for (const it of items.slice(0, 500)) {
    const f = it && libFile(it.kind, String(it.key)); if (!f || !fs.existsSync(f) || list.some((x) => x.key === it.key && x.kind === it.kind)) continue;
    let gearType = '';
    if (it.kind === 'nam') { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); gearType = (j.metadata || {}).gear_type || ''; } catch (_) {} }
    list.push({ key: it.key, kind: it.kind, name: String(it.name || '').slice(0, 160), gearType, date: 0 }); changed = true;
  }
  if (changed) fs.writeFileSync(libIndexFile(), JSON.stringify(list));
  return changed;
});
ipcMain.handle('lib:remove', (_e, { kind, key }) => { fs.writeFileSync(libIndexFile(), JSON.stringify(libIndex().filter((x) => !(x.key === key && x.kind === kind)))); return true; });

// ── Tienda integrada: TONE3000 en una ventana propia; lo que se descarga entra en la biblioteca ──
const STORE_URL = 'https://www.tone3000.com/';
let storeWin = null;
const dlDir = () => { const d = path.join(app.getPath('userData'), 'downloads'); fs.mkdirSync(d, { recursive: true }); return d; };
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
// Carpeta de sonidos a la vista: Documentos\CubeRig\Sonidos (Modelos NAM, IR, Paquetes).
// No va en la carpeta de instalación: el instalador la reescribe en cada actualización.
const soundsDir = (sub = '') => { const d = path.join(app.getPath('documents'), 'CubeRig', 'Sonidos', sub); fs.mkdirSync(d, { recursive: true }); return d; };
const SUB = { '.nam': 'Modelos NAM', '.wav': 'IR', '.zip': 'Paquetes' };
// Guarda una copia ordenada (o la mueve, si viene de Descargas). Si ya está igual, no la repite.
function archive(file, { pack = '', move = false } = {}) {
  try {
    const ext = path.extname(file).toLowerCase(); if (!SUB[ext]) return;
    const dir = pack ? path.join(soundsDir(SUB[ext]), pack.replace(/[<>:"/\\|?*]/g, '_')) : soundsDir(SUB[ext]);
    fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(file, path.extname(file)), size = fs.statSync(file).size;
    let dst = path.join(dir, base + ext);
    for (let i = 2; fs.existsSync(dst); i++) {
      if (fs.statSync(dst).size === size) { if (move) fs.rmSync(file, { force: true }); return; }
      dst = path.join(dir, `${base} (${i})${ext}`);
    }
    if (move) { try { fs.renameSync(file, dst); } catch (_) { fs.copyFileSync(file, dst); fs.rmSync(file, { force: true }); } }
    else fs.copyFileSync(file, dst);
  } catch (_) {}
}
// Duración de un WAV leyendo su cabecera (para no tomar por IR cualquier audio).
function wavSeconds(file) {
  try {
    const fd = fs.openSync(file, 'r'), b = Buffer.alloc(4096); fs.readSync(fd, b, 0, 4096, 0); fs.closeSync(fd);
    if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return Infinity;
    let o = 12, rate = 0, block = 0;
    while (o + 8 <= b.length) {
      const id = b.toString('ascii', o, o + 4), n = b.readUInt32LE(o + 4);
      if (id === 'fmt ') { rate = b.readUInt32LE(o + 12); block = b.readUInt16LE(o + 20); }
      if (id === 'data') return rate && block ? n / (rate * block) : Infinity;
      o += 8 + n + (n & 1);
    }
  } catch (_) {}
  return Infinity;
}
const IR_MAX_S = 1.5;
// Un archivo descargado: .nam → biblioteca; .wav → la ventana lo prepara como IR; .zip → se abre y se repite.
async function importDownload(file, shownName, pack = '') {
  const ext = path.extname(file).toLowerCase(), name = shownName || path.basename(file, ext);
  if (ext === '.nam' || ext === '.wav') archive(file, { pack });
  if (ext === '.nam') {
    const key = libPutData('nam', fs.readFileSync(file, 'utf8'), name);
    toWin({ ev: 'store', kind: 'nam', ok: !!key, key, name, gearType: libIndex().find((x) => x.key === key)?.gearType || '' });
  } else if (ext === '.wav') {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('store:wav', { file, name });
  } else if (ext === '.zip') {
    const out = path.join(dlDir(), path.basename(file, ext) + '-' + Date.now());
    fs.mkdirSync(out, { recursive: true });
    // El tar de Windows (bsdtar) abre ZIP; si falla, Expand-Archive de PowerShell.
    const { execFile } = require('child_process');
    const tar = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');
    const ok = await new Promise((res) => execFile(tar, ['-xf', file, '-C', out], { windowsHide: true }, (err) => res(!err)));
    if (!ok) await new Promise((res) => execFile('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $args[0] -DestinationPath $args[1] -Force', file, out], { windowsHide: true }, () => res()));
    const files = walk(out).filter((f) => /\.nam$/i.test(f) || (/\.wav$/i.test(f) && wavSeconds(f) <= IR_MAX_S));
    if (!files.length) { toWin({ ev: 'store', kind: 'zip', ok: false, name, message: 'El ZIP no trae modelos .nam ni IR .wav' }); return; }
    toWin({ ev: 'store', kind: 'zipdone', name, count: files.length });
    for (const f of files) await importDownload(f, '', name);
  } else toWin({ ev: 'store', kind: 'other', ok: false, name, message: 'CubeRig solo usa modelos .nam e IR .wav' });
}
function openStore(url) {
  if (storeWin && !storeWin.isDestroyed()) { if (url) storeWin.loadURL(url); storeWin.focus(); return; }
  const ses = session.fromPartition('persist:tone3000');
  if (!ses.__cuberig) {
    ses.__cuberig = true;
    ses.on('will-download', (_e, item) => {
      const f = path.join(dlDir(), item.getFilename().replace(/[<>:"/\|?*]/g, '_'));
      item.setSavePath(f);
      toWin({ ev: 'store', kind: 'start', name: item.getFilename() });
      item.once('done', (_ev, st) => { if (st === 'completed') importDownload(f).then(() => { if (/\.zip$/i.test(f)) archive(f); }).catch((err) => toWin({ ev: 'store', ok: false, name: item.getFilename(), message: err.message })); else toWin({ ev: 'store', ok: false, name: item.getFilename(), message: 'Descarga cancelada' }); });
    });
  }
  storeWin = new BrowserWindow({ width: 1200, height: 820, minWidth: 760, minHeight: 520, parent: mainWin || undefined, title: 'TONE3000 · CubeRig', backgroundColor: '#0b0b0c', autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'icon.ico'), webPreferences: { partition: 'persist:tone3000', contextIsolation: true, sandbox: true } });
  storeWin.loadURL(url || STORE_URL);
  // Inicios de sesión (ventanas emergentes) dentro de la tienda; el resto de enlaces externos, al navegador.
  storeWin.webContents.setWindowOpenHandler(({ url: u }) => (/^https:\/\/([\w-]+\.)*(tone3000\.com|google\.com|googleusercontent\.com|apple\.com|discord\.com|github\.com)\//.test(u)
    ? { action: 'allow', overrideBrowserWindowOptions: { parent: storeWin, autoHideMenuBar: true, webPreferences: { partition: 'persist:tone3000', contextIsolation: true, sandbox: true } } }
    : (/^https:/.test(u) && shell.openExternal(u), { action: 'deny' })));
  storeWin.on('closed', () => { storeWin = null; });
}
// Archivos soltados en la ventana (ZIP de TONE3000, o varios .nam/.wav): se copian a descargas y entran como una descarga más.
ipcMain.handle('lib:import', (_e, files) => importPaths(files));
// Carpeta «Descargas» de Windows: lo que llega de TONE3000 bajado con el navegador entra solo.
// Solo archivos nuevos mientras la app está abierta, y cuando ya terminaron de escribirse.
const seenDl = new Map();
let dlWatcher = null;
function watchDownloads() {
  let dir; try { dir = app.getPath('downloads'); } catch (_) { return; }
  if (!dir || !fs.existsSync(dir)) return;
  const started = Date.now();
  try {
    dlWatcher = fs.watch(dir, (_t, fname) => {
      if (!fname || !/\.(nam|wav|zip)$/i.test(fname)) return;
      const f = path.join(dir, String(fname));
      clearTimeout(seenDl.get(f)?.t);
      const check = (last, tries) => {
        let st; try { st = fs.statSync(f); } catch (_) { return; }
        if (!st.isFile() || Math.max(st.mtimeMs, st.birthtimeMs) < started - 2000) return;
        const sig = st.size + ':' + st.mtimeMs;
        if (seenDl.get(f)?.done === sig) return;
        // Tamaño igual en dos lecturas seguidas: la descarga terminó.
        if (sig !== last && tries < 40) { seenDl.set(f, { t: setTimeout(() => check(sig, tries + 1), 700) }); return; }
        seenDl.set(f, { done: sig });
        // Los .wav sueltos en Descargas pueden ser de cualquier cosa: solo se toman si duran como una IR.
        if (/\.wav$/i.test(f) && wavSeconds(f) > IR_MAX_S) return;
        (/\.zip$/i.test(f) ? zipHasTones(f) : Promise.resolve(true)).then((ok) => ok && importPaths([f], { move: true }).then(() => { if (mainWin && !mainWin.isDestroyed() && !mainWin.isFocused()) mainWin.flashFrame(true); })).catch(() => {});
      };
      seenDl.set(f, { t: setTimeout(() => check('', 0), 700) });
    });
  } catch (_) { dlWatcher = null; }
  // Al abrir: lo que ya estaba en Descargas de antes (modelos .nam y ZIP con sonidos; los .wav sueltos
  // viejos no, porque podrían ser cualquier audio).
  setTimeout(async () => {
    let names = []; try { names = fs.readdirSync(dir).filter((n) => /\.(nam|zip)$/i.test(n)); } catch (_) {}
    const found = [];
    for (const n of names) { const f = path.join(dir, n); if (/\.nam$/i.test(n) || await zipHasTones(f)) found.push(f); }
    if (found.length) await importPaths(found, { move: true });
  }, 4000);
}
app.on('will-quit', () => { try { dlWatcher?.close(); } catch (_) {} });
// move: el original sale de donde estaba (Descargas) y queda solo en la carpeta de sonidos.
async function importPaths(files, { move = false } = {}) {
  for (const p of (Array.isArray(files) ? files : []).slice(0, 50)) {
    const src = path.resolve(String(p || '')), ext = path.extname(src).toLowerCase();
    if (!['.nam', '.wav', '.zip'].includes(ext) || !fs.existsSync(src)) continue;
    const dst = path.join(dlDir(), Date.now() + '-' + path.basename(src).replace(/[<>:"/\\|?*]/g, '_'));
    fs.copyFileSync(src, dst);
    toWin({ ev: 'store', kind: 'start', name: path.basename(src) });
    // El nombre que se ve es el del archivo original, sin el prefijo de la copia.
    const shown = path.join(path.dirname(dst), path.basename(src));
    try {
      if (ext === '.zip') { await importDownload(dst, path.basename(src, ext)); archive(src, { move }); }
      else { fs.renameSync(dst, shown); await importDownload(shown); if (move) fs.rmSync(src, { force: true }); }
    } catch (err) { toWin({ ev: 'store', ok: false, name: path.basename(src), message: err.message }); }
  }
  return true;
}
// ¿Trae el ZIP algún .nam o una IR? (para no abrir cualquier ZIP que caiga en Descargas).
// Un ZIP de pistas también trae .wav, pero grandes: una IR pesa poco (menos de 1 MB).
function zipHasTones(file) {
  const { execFile } = require('child_process');
  const tar = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');
  return new Promise((res) => execFile(tar, ['-tvf', file], { windowsHide: true, maxBuffer: 16e6 }, (err, out) => {
    if (err) { res(false); return; }
    res(String(out).split(/\r?\n/).some((l) => {
      if (/\.nam\s*$/i.test(l)) return true;
      if (!/\.wav\s*$/i.test(l)) return false;
      const size = +(l.trim().split(/\s+/)[4] || Infinity);
      return size < 1e6;
    }));
  }));
}
ipcMain.handle('sounds:open', () => shell.openPath(soundsDir()));
ipcMain.on('store:open', (_e, url) => openStore(typeof url === 'string' && url.startsWith(STORE_URL) ? url : undefined));
// La ventana pide los bytes de un .wav descargado (solo de la carpeta de descargas).
ipcMain.handle('store:readWav', (_e, file) => { const f = path.resolve(String(file)); if (!f.startsWith(dlDir() + path.sep) || !/\.wav$/i.test(f)) return null; try { return fs.readFileSync(f); } catch (_) { return null; } });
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

// ── Actualizaciones (como LivePads): se publican en GitHub Releases; la app busca al abrir
// y cada 30 min sin molestar, descarga sola y avisa en la cabecera para reiniciar. ──
const UPD_FEED = 'https://github.com/josemontilladev/CubeRig/releases/latest/download';
let au = null, upd = { state: 'idle' }, updBusy = null;
// Registro de la pedalera: conexiones, caídas, fallos de lectura (para saber por qué se desconecta).
ipcMain.on('log:pedal', (_e, line) => {
  try { const d = path.join(app.getPath('userData'), 'logs'); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, 'pedal.log');
    try { if (fs.statSync(f).size > 512 * 1024) fs.renameSync(f, f + '.1'); } catch (_) {}
    fs.appendFileSync(f, `${new Date().toISOString()} ${String(line).slice(0, 500)}` + NL); } catch (_) {}
});
function updLog(msg) {
  try { const d = path.join(app.getPath('userData'), 'logs'); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, 'updater.log');
    try { if (fs.statSync(f).size > 256 * 1024) fs.renameSync(f, f + '.1'); } catch (_) {}
    fs.appendFileSync(f, `${new Date().toISOString()} ${String(msg).slice(0, 1500)}` + NL); } catch (_) {}
}
function setUpd(patch) { upd = { ...patch, current: app.getVersion() }; if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('update:state', upd); }
function getUpdater() {
  if (au) return au;
  try { ({ autoUpdater: au } = require('electron-updater')); } catch (_) { return null; }
  au.autoDownload = false; au.autoInstallOnAppQuit = true; au.disableDifferentialDownload = true; au.disableWebInstaller = true;
  try { au.setFeedURL({ provider: 'generic', url: UPD_FEED }); } catch (e) { updLog('feed: ' + e.message); }
  au.logger = { info: updLog, warn: updLog, error: updLog, debug: () => {} };
  au.on('download-progress', (p) => setUpd({ state: 'downloading', version: upd.version, percent: Math.round(p.percent) }));
  au.on('update-downloaded', (info) => {
    let notes = info?.releaseNotes; if (Array.isArray(notes)) notes = notes.map((n) => n?.note || '').join(NL);
    if (typeof notes === 'string') notes = notes.replace(/<[^>]+>/g, '').trim().slice(0, 600);
    setUpd({ state: 'ready', version: info?.version, notes: notes || '' });
  });
  return au;
}
const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('GitHub no respondió a tiempo')), ms))]);
async function checkUpdates(quiet) {
  if (!app.isPackaged) return { status: 'dev' };
  const u = getUpdater(); if (!u) return { status: 'error', message: 'El actualizador no está disponible' };
  if (upd.state === 'ready' || upd.state === 'downloading') return { status: upd.state, version: upd.version };
  if (updBusy) return updBusy;
  if (!quiet) setUpd({ state: 'checking' });
  updBusy = (async () => {
    try {
      const r = await timeout(u.checkForUpdates(), 45000);
      const v = r?.updateInfo?.version;
      if (v && r.isUpdateAvailable !== false && v !== app.getVersion()) {
        setUpd({ state: 'downloading', version: v, percent: 0 });
        u.downloadUpdate().catch((e) => { updLog('descarga: ' + (e?.stack || e)); setUpd({ state: quiet ? 'idle' : 'error', message: 'No se pudo descargar la actualización' }); });
        return { status: 'available', version: v };
      }
      setUpd({ state: quiet ? 'idle' : 'latest' });
      return { status: 'latest' };
    } catch (e) {
      updLog('búsqueda: ' + (e?.stack || e));
      setUpd({ state: quiet ? 'idle' : 'error', message: /ENOTFOUND|EAI_AGAIN|ERR_INTERNET|ERR_NAME/.test(String(e?.message)) ? 'Sin conexión a internet' : 'No se pudo comprobar' });
      return { status: 'error' };
    } finally { updBusy = null; }
  })();
  return updBusy;
}
ipcMain.handle('update:check', () => checkUpdates(false));
ipcMain.handle('update:state', () => upd);
ipcMain.handle('update:install', () => { if (upd.state === 'ready' && au) { try { au.quitAndInstall(true, true); } catch (e) { updLog('instalar: ' + e.message); } } });
ipcMain.handle('app:version', () => app.getVersion());

app.on('before-quit', () => { if (engine) { try { engine.stdin.write('{"cmd":"quit"}' + NL); } catch (_) {} setTimeout(() => { try { engine?.kill(); } catch (_) {} }, 800); } });

function createWindow() {
  const win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 960, minHeight: 620,
    backgroundColor: '#0b0b0c',
    title: 'CubeRig',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    autoHideMenuBar: true,
    show: false,   // se enseña ya maximizada (ocupa toda la pantalla); al restaurarla vuelve a 1320×840
    // Sin frenar temporizadores en segundo plano: los footswitches se vigilan aunque la ventana esté tapada o minimizada.
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, preload: path.join(__dirname, 'preload.cjs') },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.loadURL('cuberig://app/index.html');
  mainWin = win;
  win.on('closed', () => { mainWin = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

if (process.platform === 'win32') app.setAppUserModelId('com.cuberig.app');   // icono propio en la barra de tareas
// Una sola copia abierta: dos a la vez se pelean por la pedalera y la segunda no ve las escenas guardadas.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', () => { if (mainWin && !mainWin.isDestroyed()) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); } });
app.whenReady().then(() => {
  if (!gotLock) return;
  protocol.handle('cuberig', (req) => {
    const u = new URL(req.url);
    const file = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname)));
    if (u.host !== 'app' || !file.startsWith(ROOT + path.sep)) return new Response('No encontrado', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(ALLOWED.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => ALLOWED.has(perm));
  createWindow();
  watchDownloads();
  // Primera búsqueda a los 8 s (sin frenar el arranque) y luego cada 30 min, en silencio.
  setTimeout(() => checkUpdates(true), 8000);
  setInterval(() => checkUpdates(true), 30 * 60 * 1000);
});
app.on('window-all-closed', () => app.quit());
