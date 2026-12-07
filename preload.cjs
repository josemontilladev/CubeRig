// Puente seguro entre la ventana y el motor de audio nativo (solo estas funciones).
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('cuberigEngine', {
  available: true,
  send: (msg) => ipcRenderer.send('engine:send', msg),
  // Carga un .nam: el texto del modelo va tal cual, sin volver a codificarlo.
  loadNam: (slot, name, text) => ipcRenderer.send('engine:nam', { slot, name, text }),
  // Biblioteca (modelos e IR como archivos) y carga en el motor por clave.
  libPut: (kind, data, name) => ipcRenderer.invoke('lib:put', { kind, data, name }),
  libList: () => ipcRenderer.invoke('lib:list'),
  libNote: (items) => ipcRenderer.invoke('lib:note', items),
  libRemove: (kind, key) => ipcRenderer.invoke('lib:remove', { kind, key }),
  libStar: (kind, key, on) => ipcRenderer.invoke('lib:star', { kind, key, on }),
  // Tienda integrada (TONE3000): abrirla y recibir los .wav descargados para prepararlos como IR.
  openStore: (url) => ipcRenderer.send('store:open', url),
  readWav: (file) => ipcRenderer.invoke('store:readWav', file),
  onStoreWav: (fn) => { const h = (_e, d) => fn(d); ipcRenderer.on('store:wav', h); return () => ipcRenderer.removeListener('store:wav', h); },
  // Archivos soltados (ZIP o varios): se pasan por su ruta y entran en la biblioteca.
  importFiles: (files) => ipcRenderer.invoke('lib:import', [...files].map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  // Carpeta de sonidos (Documentos/CubeRig/Sonidos) en el explorador.
  openSounds: () => ipcRenderer.invoke('sounds:open'),
  // Registro de la pedalera (logs/pedal.log).
  log: (line) => ipcRenderer.send('log:pedal', String(line).slice(0, 500)),
  libGet: (kind, key) => ipcRenderer.invoke('lib:get', { kind, key }),
  libHas: (kind, key) => ipcRenderer.invoke('lib:has', { kind, key }),
  loadKey: (kind, slot, key, name, preload) => ipcRenderer.send('engine:loadKey', { kind, slot, key, name, preload }),
  on: (fn) => { const h = (_e, ev) => fn(ev); ipcRenderer.on('engine:event', h); return () => ipcRenderer.removeListener('engine:event', h); },
});
// Control desde el móvil: encender/apagar el servidor local, publicar el estado y recibir órdenes.
contextBridge.exposeInMainWorld('cuberigRemote', {
  start: () => ipcRenderer.invoke('remote:start'),
  stop: () => ipcRenderer.invoke('remote:stop'),
  info: () => ipcRenderer.invoke('remote:info'),
  rotate: () => ipcRenderer.invoke('remote:rotate'),
  publish: (st) => ipcRenderer.send('remote:state', st),
  onCommand: (fn) => { const h = (_e, c) => fn(c); ipcRenderer.on('remote:cmd', h); return () => ipcRenderer.removeListener('remote:cmd', h); },
  onClients: (fn) => { const h = (_e, n) => fn(n); ipcRenderer.on('remote:clients', h); return () => ipcRenderer.removeListener('remote:clients', h); },
});
// Actualizaciones de la app (GitHub Releases).
contextBridge.exposeInMainWorld('cuberigUpdate', {
  check: () => ipcRenderer.invoke('update:check'),
  state: () => ipcRenderer.invoke('update:state'),
  install: () => ipcRenderer.invoke('update:install'),
  version: () => ipcRenderer.invoke('app:version'),
  on: (fn) => { const h = (_e, s) => fn(s); ipcRenderer.on('update:state', h); return () => ipcRenderer.removeListener('update:state', h); },
});
