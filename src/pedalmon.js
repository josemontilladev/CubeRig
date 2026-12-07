// ─────────────────────────────────────────────────────────────────────────
// «Señales de la pedalera»: enseña en directo todo lo que la Cube Baby manda por su
// cuenta (footswitches, perillas, MIDI) y, mientras está abierto, pregunta su estado
// varias veces por segundo para ver si cambia. Así se sabe a simple vista si CubeRig
// está escuchando y si la pedalera avisa de algo.
// ─────────────────────────────────────────────────────────────────────────
import * as dev from './device.js';

const $ = (s, r = document) => r.querySelector(s);
const hex = (a) => a.map((b) => b.toString(16).padStart(2, '0')).join(' ');
const MAX = 200;

const M = { open: false, t0: 0, polls: 0, fails: 0, last: '', events: [], timer: 0, tick: 0, busy: false };

// Traduce lo que llega a algo legible.
function describe(e) {
  if (e.type === 'midi') {
    const [st, a = 0, b = 0] = e.data, ch = (st & 15) + 1, k = st & 0xf0;
    if (k === 0xc0) return { what: `Cambio de programa ${a}`, detail: `canal ${ch}` };
    if (k === 0xb0) return { what: `Control ${a} = ${b}`, detail: `canal ${ch}` };
    if (k === 0x90 && b) return { what: `Nota ${a} pulsada`, detail: `canal ${ch}` };
    if (k === 0x80 || k === 0x90) return { what: `Nota ${a} soltada`, detail: `canal ${ch}` };
    return { what: 'Mensaje MIDI', detail: hex(e.data) };
  }
  if (e.type === 'unsolicited') return { what: `Aviso de la pedalera (orden ${e.cmd.toString(16).padStart(2, '0')})`, detail: hex(e.payload) };
  if (e.type === 'footswitch') return { what: `Footswitch ${e.fs} pisado`, detail: e.scene != null ? `→ Escena ${e.scene}` : (e.on ? 'sección encendida' : 'sección apagada') };
  if (e.type === 'status') return { what: 'Cambió el estado de la pedalera', detail: e.text };
  return { what: e.type, detail: '' };
}
function add(e) {
  const ms = M.t0 ? performance.now() - M.t0 : 0;
  M.events.unshift({ ...describe(e), at: (ms / 1000).toFixed(1).replace('.', ',') + ' s' });
  M.events.length = Math.min(M.events.length, MAX);
  const led = $('#status-act'); if (led) { led.classList.remove('blink'); void led.offsetWidth; led.classList.add('blink'); }
  paint();
}

async function poll() {
  // Si ya se vigilan los footswitches, no se añade más tráfico: la pedalera no aguanta demasiadas lecturas.
  if (!M.open || M.busy || !dev.state.connected || dev.fsWatch.running) return;
  M.busy = true;
  try {
    const p = await dev.readStatus();
    if (p) { M.polls++; const t = hex(p); if (M.last && t !== M.last) add({ type: 'status', text: `${M.last} → ${t}` }); M.last = t; }
  } catch (_) { M.fails++; }
  M.busy = false;
}

function paint() {
  const p = $('#pedal-mon'); if (!p || p.hidden) return;
  const on = dev.state.connected;
  const secs = M.t0 ? Math.floor((performance.now() - M.t0) / 1000) : 0;
  const head = `<div class="rp-head"><b>Señales de la pedalera</b><button type="button" class="rp-x" data-pm="close" aria-label="Cerrar">×</button></div>`;
  if (!on) { p.innerHTML = `${head}<p class="rp-text">Conecta la Cube Baby para ver lo que manda al pisar los footswitches o girar las perillas.</p>`; return; }
  p.innerHTML = `${head}
    <div class="pm-live"><i class="pm-pulse"></i><div><b>Escuchando · ${secs} s</b><small>${dev.fsWatch.running ? `Footswitches vigilados · ${dev.fsWatch.polls} lecturas${dev.fsWatch.fails ? ` · ${dev.fsWatch.fails} sin respuesta` : ''}` : `${M.polls} respuestas de la pedalera${M.fails ? ` · ${M.fails} sin respuesta` : ''}`}: la conexión funciona.</small></div></div>
    <p class="rp-text">${dev.fsWatch.running ? 'Pisa A, B o C: cada pisada aparece aquí y cambia de escena (modo portátil).' : 'Los footswitches se vigilan en el modo portátil. Aquí aparece todo lo que la pedalera comunica.'}</p>
    <div class="pm-list">${M.events.length ? M.events.map((e) => `<div class="pm-ev"><span>${e.at}</span><div><b>${e.what}</b>${e.detail ? `<code>${e.detail}</code>` : ''}</div></div>`).join('')
      : '<p class="pm-empty">Todavía no ha llegado nada.</p>'}</div>
    <div class="rp-actions"><button type="button" class="btn btn-ghost" data-pm="clear"${M.events.length ? '' : ' disabled'}>Borrar lista</button></div>
    <p class="rp-note">Las perillas de la pedalera todavía no se detectan. CubeRig no está afiliado a M-VAVE/Cuvave: úsalo bajo tu responsabilidad.</p>`;
}

function open(v) {
  const p = $('#pedal-mon');
  M.open = v; p.hidden = !v; $('#status').setAttribute('aria-expanded', v);
  clearInterval(M.timer); clearInterval(M.tick);
  if (v) {
    M.t0 = performance.now(); M.polls = 0; M.fails = 0; M.last = '';
    M.timer = setInterval(poll, 150);
    M.tick = setInterval(paint, 1000);
  }
  paint();
}

export function initPedalMonitor() {
  const p = document.createElement('div');
  p.id = 'pedal-mon'; p.className = 'remote-panel pedal-mon'; p.hidden = true; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Señales de la pedalera');
  document.body.append(p);
  const btn = $('#status');
  const dot = $('#status-dot'); const led = document.createElement('i'); led.id = 'status-act'; led.className = 'status-act'; dot.after(led);
  btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', () => open(!M.open));
  p.addEventListener('click', (e) => {
    const a = e.target.closest('[data-pm]')?.dataset.pm;
    if (a === 'close') open(false); else if (a === 'clear') { M.events = []; paint(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && M.open) open(false); });
  document.addEventListener('pointerdown', (e) => { if (M.open && !p.contains(e.target) && !btn.contains(e.target)) open(false); });
  // Lo que llega aunque el panel esté cerrado también se guarda (y hace parpadear el piloto).
  dev.onDevice((e) => { if (e.type === 'unsolicited' || e.type === 'midi' || e.type === 'footswitch') add(e); else if (e.type === 'state') paint(); });
}
