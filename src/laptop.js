// ─────────────────────────────────────────────────────────────────────────
// Modo portátil: el sonido lo hace el motor nativo (bin/cuberig-engine.exe) con la
// Cube Baby como tarjeta de sonido. Cadena:
//   Entrada → Puerta → Pedal (NAM) → Amp (NAM) → Gabinete (IR) → EQ → Salida
// (el orden de pedal, amp, gabinete y EQ se puede cambiar arrastrándolos, aquí o desde el móvil)
// Aquí solo va la interfaz; el audio no pasa por la ventana (por eso no hay latencia
// del navegador). Ajustes, modelos e IR se recuerdan en este equipo.
// ─────────────────────────────────────────────────────────────────────────

import { fitChain } from './fit.js';
import { knob } from './knob.js';
import { irGraph } from './irgraph.js';
import { parseWav, prepareCabIr, floatsToBase64, base64ToFloats } from './ir.js';
import * as dev from './device.js';

const E = window.cuberigEngine;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ld = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } };
const sv = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
const fmtDb = (v) => (v > 0 ? '+' : '') + (Math.round(v * 10) / 10).toString().replace('.', ',') + ' dB';

// Perfiles de latencia: el primero es el mejor que acepta la Cube Baby (medido: ~25–30 ms ida y vuelta).
const PROFILES = [
  { id: 'min', name: 'Mínima', period: 96, exclusive: true, note: 'Modo exclusivo, bloques de 2 ms. Mientras suena, otras apps no pueden usar la Cube Baby.' },
  { id: 'low', name: 'Baja', period: 192, exclusive: true, note: 'Modo exclusivo con algo más de margen, por si oyes chasquidos.' },
  { id: 'safe', name: 'Compatible', period: 480, exclusive: false, note: 'Modo compartido de Windows: más latencia, pero otras apps pueden sonar a la vez.' },
];

const BLOCKS = [
  { id: 'input', name: 'Entrada', kind: 'stomp', color: '#5b6770', desc: 'Nivel de la guitarra que llega por USB y puerta de ruido. Toca fuerte: la barra de entrada debe quedar en verde o amarillo, nunca en rojo.' },
  { id: 'pedal', name: 'Pedal', kind: 'stomp', color: '#3f9b5a', desc: 'Un pedal capturado con NAM: overdrive, distorsión, fuzz o boost (por ejemplo de TONE3000). Va antes del ampli, como en un equipo real.' },
  { id: 'amp', name: 'Amp', kind: 'amp', desc: 'El amplificador: un modelo NAM (archivo .nam). Usa capturas de solo cabezal («amp» o «preamp») para poner tu propio gabinete después.' },
  { id: 'cab', name: 'Cab', kind: 'cab', desc: 'El gabinete: una IR en WAV a resolución completa (hasta 170 ms), sin el límite de la pedalera. Apágalo si el modelo NAM ya incluye gabinete («full rig»).' },
  { id: 'eq', name: 'EQ', kind: 'stomp', color: '#7a6bd0', desc: 'Ecualizador final y volumen de salida. Doble clic en una perilla la deja en su punto de partida.' },
];

// Bloques que se pueden reordenar (la entrada va siempre primero).
export const MOVABLE = ['pedal', 'amp', 'cab', 'eq'];
const validOrder = (o) => Array.isArray(o) && o.length === MOVABLE.length && MOVABLE.every((id) => o.includes(id));
// Rangos de cada ajuste (para la ventana y para lo que llega del móvil).
export const LT_RANGES = {
  input: [-24, 24], gate: [-96, -20], volume: [-40, 6], bass: [-12, 12], mid: [-12, 12], treble: [-12, 12], presence: [-12, 12], pedalLevel: [-12, 12], ampLevel: [-12, 12],
};
const LT_BOOLS = ['gateOn', 'pedalOn', 'ampOn', 'cabOn'];

const S = {
  order: (() => { const o = ld('cuberig.lt.order', null); return validOrder(o) ? o : [...MOVABLE]; })(),
  mode: ld('cuberig.mode', 'pedal'),
  sel: 'amp',
  running: false,
  starting: false,
  started: null,          // datos del arranque (periodos, latencia estimada)
  measuredMs: ld('cuberig.lt.measured', null),
  devices: { capture: [], playback: [] },
  cfg: ld('cuberig.lt.cfg', { in: '', out: '', profile: 'min' }),
  p: ld('cuberig.lt.params', { input: 0, gate: -62, gateOn: true, pedalOn: true, ampOn: true, cabOn: true, bass: 0, mid: 0, treble: 0, presence: 0, volume: -6, pedalLevel: 0, ampLevel: 0 }),
  amp: ld('cuberig.lt.amp', null),        // { name, meta }
  pedal: ld('cuberig.lt.pedal', null),
  cab: null,                              // { name, samples, ms }
  meter: { in: -120, out: -120, gate: false, cpu: 0 },
  engineOk: !!E,
  loopbackWas: null,
  busy: '',
};
(() => { const c = ld('cuberig.lt.cab', null); if (c) S.cab = { name: c.name, ms: c.ms, samples: base64ToFloats(c.b64) }; })();
const saveP = () => sv('cuberig.lt.params', S.p);

// ── Motor ────────────────────────────────────────────────────────────────
const send = (m) => E?.send(m);
function pushAll() {
  send({ cmd: 'set', ...S.p, order: S.order });
  for (const slot of ['amp', 'pedal']) { const t = localStorage.getItem('cuberig.lt.' + slot + '.nam'); if (t && S[slot]) E.loadNam(slot, S[slot].name, t); }
  if (S.cab) send({ cmd: 'ir', name: S.cab.name, rate: 48000, samples: floatsToBase64(S.cab.samples) });
}
E?.on((ev) => {
  if (ev.ev === 'ready') { send({ cmd: 'devices' }); pushAll(); }
  else if (ev.ev === 'devices') { S.devices = ev; pickDefaults(); if (S.mode === 'laptop') paintTop(); }
  else if (ev.ev === 'started') { S.running = true; S.starting = false; S.started = ev; paintTop(); paintChain(); toast('Audio en marcha · ' + latencyText()); }
  else if (ev.ev === 'stopped') { S.running = false; S.started = null; paintTop(); paintChain(); }
  else if (ev.ev === 'meter') { S.meter = ev; paintMeters(); }
  else if (ev.ev === 'nam') {
    if (!ev.ok) toast('No se pudo cargar el modelo: ' + (ev.message || ''), true);
    else if (!ev.cleared && S[ev.slot]) { Object.assign(S[ev.slot], { loudness: ev.loudness, trimDb: ev.trimDb, cpu: ev.cpu, loadMs: ev.loadMs }); sv('cuberig.lt.' + ev.slot, S[ev.slot]); if (S.sel === ev.slot) renderDetail(); }
  }
  else if (ev.ev === 'measure') onMeasure(ev);
  else if (ev.ev === 'error') { S.starting = false; toast(ev.message || 'Error del motor de audio', true); paintTop(); }
  else if (ev.ev === 'exit') { S.running = false; S.starting = false; paintTop(); paintChain(); if (ev.code) toast('El motor de audio se cerró (' + ev.code + ')', true); }
});
function pickDefaults() {
  const cube = (l) => l.find((d) => /usb-audio|cube/i.test(d.name))?.name || '';
  if (!S.cfg.in || !S.devices.capture.some((d) => d.name === S.cfg.in)) S.cfg.in = cube(S.devices.capture) || S.devices.capture.find((d) => d.default)?.name || '';
  if (!S.cfg.out || !S.devices.playback.some((d) => d.name === S.cfg.out)) S.cfg.out = cube(S.devices.playback) || S.devices.playback.find((d) => d.default)?.name || '';
}
const profile = () => PROFILES.find((p) => p.id === S.cfg.profile) || PROFILES[0];
function latencyText() {
  if (S.measuredMs && S.running) return `latencia medida ${Math.round(S.measuredMs)} ms`;
  const st = S.started; if (!st) return '';
  return `bloques de ${(st.outPeriod / 48).toFixed(1).replace('.', ',')} ms`;
}

// Loopback de la pedalera: apagado mientras suena (si no, la salida vuelve a entrar y acopla).
async function loopback(on) { if (!dev.state.connected) return; try { await dev.setLoopback(on); } catch (_) {} }
async function startAudio() {
  if (!E || S.starting) return;
  S.starting = true; paintTop();
  if (dev.state.connected) { try { S.loopbackWas = await dev.getLoopback(); } catch (_) { S.loopbackWas = null; } await loopback(false); }
  const pr = profile();
  send({ cmd: 'start', in: S.cfg.in, out: S.cfg.out, period: pr.period, periods: 2, exclusive: pr.exclusive });
}
async function stopAudio() {
  send({ cmd: 'stop' });
  if (S.loopbackWas) await loopback(true);
  S.loopbackWas = null;
}
// Medición real: un clic sale, vuelve por el loopback de la pedalera y se cronometra.
async function measure() {
  if (!S.running) return;
  if (!dev.state.connected) { toast('Para medir, la pedalera tiene que estar conectada (se usa su loopback)', true); return; }
  S.busy = 'measure'; paintTop();
  send({ cmd: 'set', volume: -90 });
  await loopback(true);
  send({ cmd: 'measure' });
}
async function onMeasure(ev) {
  await loopback(false);
  send({ cmd: 'set', volume: S.p.volume });
  S.busy = '';
  if (ev.ok) { S.measuredMs = ev.ms; sv('cuberig.lt.measured', ev.ms); toast(`Latencia real (ida y vuelta): ${Math.round(ev.ms)} ms`); }
  else toast(ev.message || 'No se pudo medir', true);
  paintTop();
}

// ── Carga de archivos ────────────────────────────────────────────────────
function namMeta(text) {
  try {
    const j = JSON.parse(text);
    const m = j.metadata || j.config?.submodels?.[j.config.submodels.length - 1]?.model?.metadata || {};
    return { gear: [m.gear_make, m.gear_model].filter(Boolean).join(' '), type: m.gear_type || '', tone: m.tone_type || '', author: m.modeled_by || '', arch: j.architecture || '' };
  } catch (_) { return null; }
}
async function loadNamFile(slot, file) {
  const text = await file.text();
  const meta = namMeta(text);
  if (!meta) { toast('El archivo no es un modelo .nam', true); return; }
  if (text.length > 6e6) { toast('Modelo demasiado grande', true); return; }
  S[slot] = { name: file.name.replace(/\.nam$/i, ''), meta };
  sv('cuberig.lt.' + slot, S[slot]);
  try { localStorage.setItem('cuberig.lt.' + slot + '.nam', text); } catch (_) { toast('Modelo cargado (demasiado grande para recordarlo al reabrir)'); }
  E.loadNam(slot, S[slot].name, text);
  S.sel = slot; paintChain(); renderDetail();
}
async function loadCabFile(file) {
  try {
    const w = parseWav(new Uint8Array(await file.arrayBuffer()));
    const ir = prepareCabIr(w);
    S.cab = { name: file.name.replace(/\.wav$/i, ''), samples: ir.samples, ms: ir.ms };
    sv('cuberig.lt.cab', { name: S.cab.name, ms: ir.ms, b64: floatsToBase64(ir.samples) });
    send({ cmd: 'ir', name: S.cab.name, rate: 48000, samples: floatsToBase64(ir.samples) });
    S.sel = 'cab'; paintChain(); renderDetail();
  } catch (err) { toast('No se pudo leer la IR: ' + err.message, true); }
}
function pickFile(accept, fn) {
  const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
  i.onchange = () => { const f = i.files?.[0]; if (f) fn(f); }; i.click();
}

// ── Interfaz ─────────────────────────────────────────────────────────────
let toastFn = () => {};
const toast = (m, e) => toastFn(m, e);

function paintTop() {
  const t = $('#lt-top'); if (!t) return;
  const opt = (list, cur) => list.map((d) => `<option${d.name === cur ? ' selected' : ''}>${esc(d.name)}</option>`).join('') || '<option value="">(sin dispositivos)</option>';
  const pr = profile();
  const live = S.running;
  t.innerHTML = `
    <div class="lt-field"><span>Entrada</span><select data-cfg="in">${opt(S.devices.capture, S.cfg.in)}</select></div>
    <div class="lt-field"><span>Salida</span><select data-cfg="out">${opt(S.devices.playback, S.cfg.out)}</select></div>
    <div class="lt-field"><span>Latencia</span><select data-cfg="profile" title="${esc(pr.note)}">${PROFILES.map((p) => `<option value="${p.id}"${p.id === pr.id ? ' selected' : ''}>${p.name}</option>`).join('')}</select></div>
    <button type="button" class="btn ${live ? 'btn-stop' : 'btn-primary'} lt-power" data-act="power"${!E || S.starting ? ' disabled' : ''}>${S.starting ? 'Arrancando…' : live ? 'Parar audio' : 'Encender audio'}</button>
    <div class="lt-stats">
      <span class="lt-stat"><i class="dot${live ? ' on' : ''}"></i>${live ? esc(latencyText()) : E ? 'Audio parado' : 'Motor no disponible'}</span>
      ${live ? `<button type="button" class="linkbtn" data-act="measure"${S.busy ? ' disabled' : ''} title="Usa el loopback de la pedalera para cronometrar un clic">${S.busy === 'measure' ? 'Midiendo…' : 'Medir latencia'}</button>` : ''}
      <span class="lt-stat" data-ref="cpu"></span>
    </div>`;
  t.querySelectorAll('[data-cfg]').forEach((s) => s.addEventListener('change', () => { S.cfg[s.dataset.cfg] = s.value; sv('cuberig.lt.cfg', S.cfg); if (S.running) startAudio(); else paintTop(); }));
  t.querySelector('[data-act="power"]')?.addEventListener('click', () => (S.running ? stopAudio() : startAudio()));
  t.querySelector('[data-act="measure"]')?.addEventListener('click', measure);
  paintMeters();
}

function meterHtml(id, label) { return `<div class="lt-meter" data-meter="${id}"><div class="lt-meter-bar"><i></i></div><span>${label}</span></div>`; }
function paintMeters() {
  const set = (id, db) => {
    const m = document.querySelector(`[data-meter="${id}"] i`); if (!m) return;
    const t = Math.max(0, Math.min(1, (db + 60) / 60));
    m.style.transform = `scaleY(${t})`;
    m.parentElement.parentElement.classList.toggle('hot', db > -3);
  };
  set('in', S.running ? S.meter.in : -120); set('out', S.running ? S.meter.out : -120);
  const c = document.querySelector('[data-ref="cpu"]'); if (c) c.textContent = S.running ? `Procesador ${Math.round((S.meter.cpu || 0) * 100)} %` : '';
  const g = document.querySelector('[data-fx="input"]'); if (g) g.classList.toggle('gate-closed', S.running && S.p.gateOn && !S.meter.gate);
}

const isOn = (b) => (b.id === 'pedal' ? S.p.pedalOn && !!S.pedal : b.id === 'amp' ? S.p.ampOn && !!S.amp : b.id === 'cab' ? S.p.cabOn && !!S.cab : b.id === 'input' ? S.p.gateOn : true);
function blockHtml(b) {
  const on = isOn(b) ? ' is-on' : '';
  if (b.kind === 'amp') {
    return `<button type="button" class="fx${on}" data-fx="amp" aria-label="Amplificador"><div class="ampbox"><div class="ampbox-top"><span>Amp · NAM</span><span class="led"></span></div>
      <div class="ampbox-grill"><b>${esc(S.amp ? (S.amp.meta?.gear || S.amp.name) : 'Sin modelo')}</b><small>${S.amp ? esc(S.amp.meta?.gear ? S.amp.name : 'Modelo NAM') : 'Carga un .nam'}</small></div></div></button>`;
  }
  if (b.kind === 'cab') return `<button type="button" class="fx${on}" data-fx="cab" aria-label="Gabinete"><div class="cabbox"><span class="cone"></span><b class="cabname" title="${esc(S.cab?.name || '')}">${esc(S.cab ? S.cab.name : 'Sin IR')}</b></div></button>`;
  const sub = b.id === 'pedal' ? (S.pedal ? S.pedal.meta?.gear || S.pedal.name : 'Vacío') : b.id === 'input' ? 'Puerta' : 'Tono';
  return `<button type="button" class="fx${on}" data-fx="${b.id}" style="--c:${b.color}" aria-label="${esc(b.name)}">
    <div class="stomp"><span class="led"></span><span class="stomp-sub">${esc(sub.slice(0, 16))}</span><span class="label">${esc(b.name)}</span>${b.id === 'eq' ? '' : `<span class="switch" data-toggle="${b.id}" role="button" aria-label="Encender o apagar ${esc(b.name)}"></span>`}</div></button>`;
}
function paintChain() {
  const c = $('#lt-chain'); if (!c) return;
  const blocks = [BLOCKS[0], ...S.order.map((id) => BLOCKS.find((b) => b.id === id))];
  c.innerHTML = `${meterHtml('in', 'IN')}${blocks.map(blockHtml).join('')}${meterHtml('out', 'OUT')}`;
  c.querySelectorAll('.fx').forEach((b) => {
    b.classList.toggle('sel', b.dataset.fx === S.sel);
    if (MOVABLE.includes(b.dataset.fx)) { b.draggable = true; b.title = 'Arrastra para cambiar el orden de la cadena'; }
  });
  requestAnimationFrame(drawCables);
  paintMeters();
}
function drawCables() {
  const board = $('#lt-board'), svg = $('#lt-cables'); if (!board || !svg || board.offsetParent === null) return;
  const br = board.getBoundingClientRect(), nodes = [...$('#lt-chain').children];
  svg.style.width = svg.style.height = '0'; fitChain(board, $('#lt-chain')); const W = board.scrollWidth, H = board.scrollHeight;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.width = W + 'px'; svg.style.height = H + 'px';
  let d = '';
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i].getBoundingClientRect(), b = nodes[i + 1].getBoundingClientRect();
    const ay = a.top + a.height / 2 - br.top + board.scrollTop, by = b.top + b.height / 2 - br.top + board.scrollTop;
    const ax = a.right - br.left + board.scrollLeft, bx = b.left - br.left + board.scrollLeft, mx = (ax + bx) / 2;
    d += `M${ax} ${ay} C${mx} ${ay} ${mx} ${by} ${bx} ${by} `;
  }
  svg.innerHTML = `<path d="${d}"/>`;
}

function setP(k, v) { S.p[k] = v; saveP(); send({ cmd: 'set', [k]: v }); }
function setOrder(o) {
  if (!validOrder(o) || o.join() === S.order.join()) return;
  S.order = [...o]; sv('cuberig.lt.order', S.order);
  send({ cmd: 'set', order: S.order }); paintChain();
}
// Arrastrar un bloque sobre otro en la ventana: se coloca en su sitio.
function initDrag(chain) {
  let dragId = null;
  chain.addEventListener('dragstart', (e) => {
    const b = e.target.closest('[data-fx]'); if (!b || !MOVABLE.includes(b.dataset.fx)) return;
    dragId = b.dataset.fx; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-cuberig-block', dragId);
    requestAnimationFrame(() => b.classList.add('dragging'));
  });
  chain.addEventListener('dragend', () => { dragId = null; chain.querySelectorAll('.dragging, .drop-before, .drop-after').forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after')); });
  const target = (e) => {
    const b = e.target.closest('[data-fx]'); if (!b || !dragId || !MOVABLE.includes(b.dataset.fx) || b.dataset.fx === dragId) return null;
    const r = b.getBoundingClientRect(); return { b, after: e.clientX > r.left + r.width / 2 };
  };
  chain.addEventListener('dragover', (e) => {
    if (!dragId) return;
    e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move';
    chain.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    const t = target(e); if (t) t.b.classList.add(t.after ? 'drop-after' : 'drop-before');
  });
  chain.addEventListener('drop', (e) => {
    if (!dragId) return;
    e.preventDefault(); e.stopPropagation();
    const t = target(e); if (!t) return;
    const o = S.order.filter((id) => id !== dragId);
    o.splice(o.indexOf(t.b.dataset.fx) + (t.after ? 1 : 0), 0, dragId);
    setOrder(o);
  });
}

// ── Control desde el móvil ──────────────────────────────────────────────
const blockName = (id) => (id === 'amp' ? S.amp?.name : id === 'pedal' ? S.pedal?.name : id === 'cab' ? S.cab?.name : '') || '';
export const laptopRemote = {
  state: () => ({
    running: S.running, starting: S.starting, engine: !!E, order: S.order, p: S.p, ranges: LT_RANGES,
    blocks: Object.fromEntries(BLOCKS.map((b) => [b.id, { name: b.name, loaded: b.id === 'input' || b.id === 'eq' || !!S[b.id], model: blockName(b.id), on: isOn(b) }])),
    meter: S.running ? { in: Math.round(S.meter.in), out: Math.round(S.meter.out), gate: !!S.meter.gate } : null,
    latency: S.running ? latencyText() : '',
  }),
  apply(c) {
    if (c.t === 'lt.set' && LT_RANGES[c.k] && Number.isFinite(c.v)) {
      const [lo, hi] = LT_RANGES[c.k]; setP(c.k, Math.round(Math.min(hi, Math.max(lo, c.v)) * 2) / 2);
    } else if (c.t === 'lt.set' && LT_BOOLS.includes(c.k) && typeof c.v === 'boolean') {
      setP(c.k, c.v); paintChain();
    } else if (c.t === 'lt.order') setOrder(c.order);
    else if (c.t === 'lt.power') { if (S.running) stopAudio(); else if (!S.starting) startAudio(); return; }
    else return;
    if (S.mode === 'laptop') schedulePaint();
  },
};
let paintQueued = false;
function schedulePaint() { if (paintQueued) return; paintQueued = true; requestAnimationFrame(() => { paintQueued = false; paintChain(); renderDetail(); }); }
function toggle(id) {
  const key = { input: 'gateOn', pedal: 'pedalOn', amp: 'ampOn', cab: 'cabOn' }[id]; if (!key) return;
  setP(key, !S.p[key]); paintChain(); if (S.sel === id) renderDetail();
}

function namPanel(slot) {
  const m = S[slot];
  const what = slot === 'amp' ? 'amplificador' : 'pedal';
  if (!m) {
    return `<div class="lt-drop" data-drop="${slot}"><b>Arrastra aquí un modelo .nam</b><span>o</span><button type="button" class="btn btn-primary" data-load="${slot}">Elegir archivo…</button>
      <a class="linkbtn" href="https://www.tone3000.com/search?gear=${slot === 'amp' ? 'amp' : 'pedal'}" target="_blank" rel="noopener">Buscar ${what}es en TONE3000 ↗</a></div>`;
  }
  const mt = m.meta || {};
  const rows = [['Equipo', mt.gear], ['Tipo', { amp: 'Amplificador', pedal: 'Pedal', amp_cab: 'Ampli con gabinete', amp_pedal_cab: 'Equipo completo', preamp: 'Previo' }[mt.type] || mt.type], ['Sonido', { clean: 'Limpio', overdrive: 'Overdrive', crunch: 'Crunch', hi_gain: 'Alta ganancia', fuzz: 'Fuzz' }[mt.tone] || mt.tone],
    ['Capturado por', mt.author], ['Volumen', m.trimDb != null ? `igualado automáticamente (${fmtDb(Math.round(m.trimDb * 10) / 10)})` : 'se iguala al cargarlo'],
    ['Consumo', m.cpu != null ? `${m.cpu < 0.15 ? 'Ligero' : m.cpu < 0.3 ? 'Medio' : 'Alto'} · ${Math.round(m.cpu * 100)} % de un núcleo` : ''], ['Arquitectura', mt.arch]].filter((r) => r[1]);
  const fullRig = /cab/.test(mt.type || '');
  return `<div class="lt-model"><div class="lt-model-head"><div><b>${esc(m.name)}</b><span>${esc(mt.gear || 'Modelo NAM')}</span></div>
      <button type="button" class="onoff${isOn({ id: slot }) ? ' on' : ''}" data-onoff="${slot}">${isOn({ id: slot }) ? 'Encendido' : 'Apagado'}</button></div>
    <div class="lt-model-body"><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl><div class="knobs" data-ref="knobs"></div></div>
    ${fullRig && S.p.cabOn && S.cab ? '<p class="lt-warn">Este modelo ya incluye gabinete: apaga el bloque Cab para no sumar dos.</p>' : ''}
    <div class="lt-actions"><button type="button" class="btn btn-ghost" data-load="${slot}">Cambiar modelo…</button><button type="button" class="btn btn-ghost" data-clear="${slot}">Quitar</button></div></div>`;
}

function renderDetail() {
  const d = $('#lt-detail'); if (!d) return;
  const b = BLOCKS.find((x) => x.id === S.sel);
  let ctl = '';
  if (b.id === 'pedal' || b.id === 'amp') ctl = namPanel(b.id);
  else if (b.id === 'cab') {
    ctl = S.cab
      ? `<div class="irpanel"><div class="irpanel-main"><div class="irpanel-head"><div><b>${esc(S.cab.name)}</b><span>${Math.round(S.cab.ms)} ms · 48 kHz · volumen igualado</span></div></div>${irGraph(S.cab.samples)}</div>
         <div class="irpanel-side"><button type="button" class="onoff${S.p.cabOn ? ' on' : ''}" data-onoff="cab">${S.p.cabOn ? 'Encendido' : 'Apagado'}</button><button type="button" class="btn btn-ghost" data-load="cab">Cambiar IR…</button><button type="button" class="btn btn-ghost" data-clear="cab">Quitar</button>
         <span class="note">Sin límite de 512 muestras: aquí la IR suena entera.</span></div></div>`
      : `<div class="lt-drop" data-drop="cab"><b>Arrastra aquí una IR (WAV)</b><span>o</span><button type="button" class="btn btn-primary" data-load="cab">Elegir archivo…</button>
         <a class="linkbtn" href="https://www.tone3000.com/search?gear=ir" target="_blank" rel="noopener">Buscar IR en TONE3000 ↗</a></div>`;
  } else ctl = '<div class="knobs" data-ref="knobs"></div>';
  d.innerHTML = `<div class="detail-info"><small>Bloque</small><h2>${esc(b.name)}</h2><p>${esc(b.desc)}</p>
      ${b.id === 'input' ? `<button type="button" class="onoff${S.p.gateOn ? ' on' : ''}" data-onoff="input">${S.p.gateOn ? 'Puerta encendida' : 'Puerta apagada'}</button>` : ''}</div>
    <div class="detail-ctl">${ctl}</div>`;
  const kEl = d.querySelector('[data-ref="knobs"]');
  const add = (k, label, spec) => { const kb = knob({ label, spec, onInput: (v) => setP(k, v) }); kb.set(S.p[k]); kEl.append(kb.el); };
  if ((b.id === 'amp' || b.id === 'pedal') && kEl) add(b.id + 'Level', 'Nivel', { min: -12, max: 12, step: 0.5, def: 0, center: 0, fmt: fmtDb });
  if (b.id === 'input') {
    add('input', 'Entrada', { min: -24, max: 24, step: 0.5, def: 0, center: 0, fmt: fmtDb });
    add('gate', 'Umbral puerta', { min: -96, max: -20, step: 1, def: -62, fmt: (v) => v + ' dB' });
  } else if (b.id === 'eq') {
    for (const [k, l] of [['bass', 'Graves'], ['mid', 'Medios'], ['treble', 'Agudos'], ['presence', 'Presencia']]) add(k, l, { min: -12, max: 12, step: 0.5, def: 0, center: 0, fmt: fmtDb });
    add('volume', 'Volumen', { min: -40, max: 6, step: 0.5, def: -6, fmt: fmtDb });
  }
  d.querySelectorAll('[data-onoff]').forEach((x) => x.addEventListener('click', () => toggle(x.dataset.onoff)));
  d.querySelectorAll('[data-load]').forEach((x) => x.addEventListener('click', () => {
    const s = x.dataset.load;
    if (s === 'cab') pickFile('.wav,audio/wav', loadCabFile); else pickFile('.nam', (f) => loadNamFile(s, f));
  }));
  d.querySelectorAll('[data-clear]').forEach((x) => x.addEventListener('click', () => {
    const s = x.dataset.clear;
    if (s === 'cab') { S.cab = null; localStorage.removeItem('cuberig.lt.cab'); send({ cmd: 'ir_clear' }); }
    else { S[s] = null; localStorage.removeItem('cuberig.lt.' + s); localStorage.removeItem('cuberig.lt.' + s + '.nam'); send({ cmd: 'nam_clear', slot: s }); }
    paintChain(); renderDetail();
  }));
  d.querySelectorAll('[data-drop]').forEach((z) => {
    z.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.add('over'); });
    z.addEventListener('dragleave', () => z.classList.remove('over'));
    z.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.remove('over'); const f = e.dataTransfer.files?.[0]; if (!f) return; if (z.dataset.drop === 'cab') loadCabFile(f); else loadNamFile(z.dataset.drop, f); });
  });
}

// Arrastrar un archivo a la ventana en modo portátil: .nam al bloque elegido (o al ampli), .wav al gabinete.
function onWindowDrop(e) {
  if (S.mode !== 'laptop') return false;
  const f = e.dataTransfer?.files?.[0]; if (!f) return false;
  e.preventDefault();
  if (/\.nam$/i.test(f.name)) loadNamFile(S.sel === 'pedal' ? 'pedal' : 'amp', f);
  else if (/\.wav$/i.test(f.name)) loadCabFile(f);
  else toast('Arrastra un modelo .nam o una IR .wav', true);
  return true;
}

export function setMode(mode) {
  S.mode = mode; sv('cuberig.mode', mode);
  document.body.classList.toggle('mode-laptop', mode === 'laptop');
  document.querySelectorAll('[data-mode]').forEach((b) => { b.classList.toggle('on', b.dataset.mode === mode); b.setAttribute('aria-selected', b.dataset.mode === mode); });
  if (mode === 'laptop') { if (E) send({ cmd: 'devices' }); paintTop(); paintChain(); renderDetail(); }
}

export function initLaptop({ toast: t }) {
  toastFn = t;
  $('#lt-chain').addEventListener('click', (e) => {
    const tg = e.target.closest('[data-toggle]');
    if (tg) { e.stopPropagation(); toggle(tg.dataset.toggle); return; }
    const b = e.target.closest('[data-fx]'); if (!b) return;
    S.sel = b.dataset.fx; paintChain(); renderDetail();
  });
  initDrag($('#lt-chain'));
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  window.addEventListener('drop', (e) => { if (onWindowDrop(e)) e.stopImmediatePropagation(); }, true);
  window.addEventListener('resize', () => requestAnimationFrame(drawCables));
  new ResizeObserver(() => requestAnimationFrame(drawCables)).observe($('#lt-board'));
  if (!E) { S.engineOk = false; }
  else send({ cmd: 'devices' });   // arranca el motor (y con «ready» se le pasan ajustes y modelos)
  setMode(S.mode);
  // Al cerrar la ventana: deja el loopback de la pedalera como estaba.
  window.addEventListener('beforeunload', () => { if (S.running && S.loopbackWas) loopback(true); });
}
