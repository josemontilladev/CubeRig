// Puente seguro entre la ventana y el motor de audio nativo (solo estas funciones).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cuberigEngine', {
  available: true,
  send: (msg) => ipcRenderer.send('engine:send', msg),
  // Carga un .nam: el texto del modelo va tal cual, sin volver a codificarlo.
  loadNam: (slot, name, text) => ipcRenderer.send('engine:nam', { slot, name, text }),
  on: (fn) => { const h = (_e, ev) => fn(ev); ipcRenderer.on('engine:event', h); return () => ipcRenderer.removeListener('engine:event', h); },
});
