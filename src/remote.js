// ─────────────────────────────────────────────────────────────────────────
// Control desde el móvil (lado de la ventana). El servidor vive en el proceso
// principal (remote.cjs); aquí se enciende o apaga, se enseña el QR, se publica el
// estado cuando cambia y se aplican las órdenes que llegan del móvil.
// ─────────────────────────────────────────────────────────────────────────
import { setMode, laptopRemote } from './laptop.js';
import { icon } from './icons.js';

const R = window.cuberigRemote;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let info = { on: false, clients: 0 };
let pedal = null, toast = () => {};
let last = '', timer = 0;

function snapshot() {
  return { v: 1, mode: document.body.classList.contains('mode-laptop') ? 'laptop' : 'pedal', laptop: laptopRemote.state(), pedal: pedal.state() };
}
// Se publica solo si algo cambió; con móviles conectados, unas 8 veces por segundo (medidores incluidos).
function publish(force) {
  if (!info.on) return;
  const s = JSON.stringify(snapshot());
  if (!force && s === last) return;
  last = s; R.publish(JSON.parse(s));
}
function loop() { clearInterval(timer); if (info.on && info.clients > 0) timer = setInterval(() => publish(false), 120); }

function apply(c) {
  if (c.t === 'mode' && (c.mode === 'pedal' || c.mode === 'laptop')) setMode(c.mode);
  else if (c.t.startsWith('lt.')) laptopRemote.apply(c);
  else if (c.t.startsWith('pd.')) pedal.apply(c);
  setTimeout(() => publish(false), 30);
}

// ── Ventana del QR ───────────────────────────────────────────────────────
function paintButton() {
  const b = $('#btn-remote'); if (!b) return;
  b.classList.toggle('live', info.on);
  b.innerHTML = `${icon('phone')}${info.on && info.clients ? `<i class="count">${info.clients}</i>` : ''}`;
  b.title = info.on ? (info.clients ? `${info.clients} móvil(es) conectado(s)` : 'Control desde el móvil: encendido, esperando al móvil') : 'Controlar CubeRig desde el móvil';
}
function paintPanel() {
  const p = $('#remote-panel'); if (!p || p.hidden) return;
  if (!info.on) {
    p.innerHTML = `<div class="rp-head">${icon('phone')}<b>Control desde el móvil</b><button type="button" class="rp-x" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
      <p class="rp-text">Ajusta los efectos y cambia el orden de la cadena desde el teléfono, sin cables ni apps: solo la cámara y el navegador.</p>
      ${info.error ? `<p class="rp-err">${esc(info.error)}</p>` : ''}
      <button type="button" class="btn btn-primary rp-wide" data-act="start">${icon('qr')}Activar y mostrar el QR</button>
      <p class="rp-note">El móvil tiene que estar en la misma wifi que este equipo. Si Windows pregunta por el firewall, permite el acceso en redes privadas.</p>`;
  } else {
    const others = (info.urls || []).slice(1);
    p.innerHTML = `<div class="rp-head">${icon('qr')}<b>Escanea con el móvil</b><button type="button" class="rp-x" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
      ${info.url ? `<div class="rp-qr">${info.svg}</div>
      <div class="rp-url"><code>${esc(info.url)}</code><button type="button" class="rp-icon" data-act="copy" title="Copiar el enlace" aria-label="Copiar el enlace">${icon('copy')}</button></div>`
      : '<p class="rp-err">Este equipo no está conectado a ninguna red. Conéctalo a la wifi y vuelve a abrir esta ventana.</p>'}
      <p class="rp-status"><i class="dot${info.clients ? ' on' : ''}"></i>${info.clients ? `${info.clients === 1 ? 'Un móvil conectado' : info.clients + ' móviles conectados'}` : 'Esperando al móvil…'}</p>
      ${others.length ? `<details class="rp-more"><summary>¿No conecta? Otras direcciones de este equipo</summary>${others.map((u) => `<div><code>${esc(u.url)}</code><small>${esc(u.name)}</small></div>`).join('')}</details>` : ''}
      <div class="rp-actions"><button type="button" class="btn btn-text" data-act="rotate" title="Crea un enlace nuevo: los móviles con el anterior dejan de tener acceso">${icon('refresh')}Nuevo enlace</button><button type="button" class="btn btn-text danger" data-act="stop">${icon('power')}Desactivar</button></div>`;
  }
}
async function act(a) {
  if (a === 'close') { $('#remote-panel').hidden = true; return; }
  if (a === 'start') { info = await R.start(); localStorage.setItem('cuberig.remote.on', info.on ? '1' : '0'); if (info.on) publish(true); }
  else if (a === 'stop') { info = await R.stop(); localStorage.setItem('cuberig.remote.on', '0'); }
  else if (a === 'rotate') { info = await R.rotate(); toast('Enlace nuevo: vuelve a escanear el código en el móvil'); }
  else if (a === 'copy') {
    try { await navigator.clipboard.writeText(info.url); } catch (_) { return; }
    const c = $('#remote-panel [data-act="copy"]'); if (c) { c.innerHTML = icon('check'); c.classList.add('done'); setTimeout(() => { c.innerHTML = icon('copy'); c.classList.remove('done'); }, 1400); }
    return;
  }
  loop(); paintButton(); paintPanel();
}

export async function initRemote({ pedalAdapter, toast: t }) {
  pedal = pedalAdapter; toast = t;
  const actions = $('.top-actions');
  if (!R || !actions) return;
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'btn-remote'; b.className = 'btn btn-ghost btn-icon btn-remote'; b.setAttribute('aria-label', 'Control desde el móvil');
  actions.prepend(b);
  const panel = document.createElement('div');
  panel.id = 'remote-panel'; panel.className = 'remote-panel'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Control desde el móvil');
  document.body.append(panel);
  b.addEventListener('click', async () => { panel.hidden = !panel.hidden; if (!panel.hidden && info.on) info = await R.info(); paintPanel(); });
  panel.addEventListener('click', (e) => { const x = e.target.closest('[data-act]'); if (x) act(x.dataset.act); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') panel.hidden = true; });
  document.addEventListener('pointerdown', (e) => { if (!panel.hidden && !panel.contains(e.target) && !b.contains(e.target)) panel.hidden = true; });

  R.onCommand(apply);
  R.onClients((n) => { const before = info.clients; info.clients = n; if (n > before) { publish(true); if (before === 0) toast('Móvil conectado'); } loop(); paintButton(); paintPanel(); });
  // Si estaba activado la última vez, se vuelve a activar solo (el enlace del móvil sigue valiendo).
  if (localStorage.getItem('cuberig.remote.on') === '1') { info = await R.start(); if (info.on) publish(true); }
  paintButton();
}
