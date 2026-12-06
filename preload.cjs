// Puente seguro entre la ventana y el motor de audio nativo (solo estas funciones).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cuberigEngine', {
  available: true,
  send: (msg) => ipcRenderer.send('engine:send', msg),
  // Carga un .nam: el texto del modelo va tal cual, sin volver a codificarlo.
  loadNam: (slot, name, text) => ipcRenderer.send('engine:nam', { slot, name, text }),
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
