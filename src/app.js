// ─────────────────────────────────────────────────────────────────────────
// CubeRig: el editor. Tablero de pedales (IN → Amp → Cab → Mod → Delay → Reverb →
// OUT), pestañas con los 3 presets de la pedalera y panel con las perillas del
// efecto elegido. Cada perilla cambia la pedalera en vivo; «Guardar» lo deja
// grabado en su memoria. Sin pedal funciona en modo demo.
// ─────────────────────────────────────────────────────────────────────────

import { PARAMS, EFFECTS, AMP_MODELS, CABS, FACTORY, decodePreset, encodePreset, clampParam, PRESET_COUNT, modLabel } from './model.js';
import * as dev from './device.js';
import { parseWav, prepareIr, livePayload, response, parseIrRecord, toWav } from './ir.js';

const $ = (s) => document.querySelector(s);
const ld = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } };
const sv = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LETTERS = ['A', 'B', 'C'];

const S = {
  presets: FACTORY.map((b) => decodePreset(b)),   // lo que se edita
  saved: FACTORY.map((b) => decodePreset(b)),     // lo que tiene guardado la pedalera
  names: ld('cuberig.names', ['Limpio', 'Crunch', 'Lead']),
  cur: 0,
  sel: 'amp',
  ir: null,          // IR importada: { name, wav, prep, mode, distance, onPedal, sending }
  cabIrs: [],        // las 8 IR guardadas en la pedalera, leídas al conectar
  cabLoading: null,  // progreso de esa lectura (0–1) o null
};
const P = () => S.presets[S.cur];
const dirty = () => S.presets.some((p, i) => JSON.stringify(encodePreset(p)) !== JSON.stringify(encodePreset(S.saved[i])));

// ── Perilla ───────────────────────────────────────────────────────────────
let kid = 0;
function knob({ key, label, onInput }) {
  const p = PARAMS[key];
  const el = document.createElement('div');
  el.className = 'knob'; el.tabIndex = 0;
  el.setAttribute('role', 'slider'); el.setAttribute('aria-label', label);
  el.setAttribute('aria-valuemin', p.min); el.setAttribute('aria-valuemax', p.max);
  const id = 'capg' + (++kid);
  el.innerHTML = `<svg viewBox="0 0 70 70" aria-hidden="true"><defs><radialGradient id="${id}" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#5b6066"/><stop offset="1" stop-color="#1b1e21"/></radialGradient></defs>
    <path class="trk" d=""/><path class="arc" d=""/><circle cx="35" cy="35" r="20" fill="url(#${id})"/><line class="ptr" x1="35" y1="35" x2="35" y2="19"/></svg><b></b><small>${esc(label)}</small>`;
  const A0 = -135, A1 = 135, R = 29;
  const pt = (a) => { const r = (a - 90) * Math.PI / 180; return [35 + R * Math.cos(r), 35 + R * Math.sin(r)]; };
  const arc = (a0, a1) => { const [x0, y0] = pt(a0), [x1, y1] = pt(a1); return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
  el.querySelector('.trk').setAttribute('d', arc(A0, A1));
  let val = p.min;
  const paint = () => {
    const t = (val - p.min) / (p.max - p.min || 1), a = A0 + t * (A1 - A0);
    el.querySelector('.arc').setAttribute('d', t > 0.001 ? arc(A0, a) : '');
    el.querySelector('.ptr').setAttribute('transform', `rotate(${a} 35 35)`);
    el.querySelector('b').textContent = key === 'mod' ? modLabel(val) : val;
    el.setAttribute('aria-valuenow', val);
  };
  const set = (v, emit) => { const nv = clampParam(key, v); if (nv === val) return; val = nv; paint(); if (emit) onInput(val); };
  const svg = el.querySelector('svg');
  svg.addEventListener('pointerdown', (e) => {
    e.preventDefault(); svg.setPointerCapture(e.pointerId);
    const y0 = e.clientY, v0 = val, range = p.max - p.min;
    const move = (ev) => set(v0 + ((y0 - ev.clientY) / (ev.shiftKey ? 600 : 160)) * range, true);
    const up = () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', up);
  });
  el.addEventListener('wheel', (e) => { e.preventDefault(); set(val + (e.deltaY < 0 ? 1 : -1), true); }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const st = Math.max(1, Math.round((p.max - p.min) / 20));
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); set(val + (e.shiftKey ? 1 : st), true); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); set(val - (e.shiftKey ? 1 : st), true); }
  });
  return { el, set: (v) => { val = clampParam(key, v); paint(); } };
}

// ── Cambios ───────────────────────────────────────────────────────────────
function change(key, value) {
  P()[key] = clampParam(key, value);
  dev.setLive(S.cur, key, P()[key]);
  paintChain(); paintDirty();
}

// ── Pestañas de presets ───────────────────────────────────────────────────
function renderPresets() {
  $('#presets').innerHTML = S.presets.map((_, i) => `<button type="button" role="tab" class="preset${i === S.cur ? ' on' : ''}" data-i="${i}" aria-selected="${i === S.cur}" title="Doble clic para cambiar el nombre"><b>${LETTERS[i]}</b><span>${esc(S.names[i])}</span></button>`).join('');
}
$('#presets').addEventListener('click', (e) => {
  const b = e.target.closest('.preset'); if (!b || b.querySelector('input')) return;
  S.cur = +b.dataset.i; renderAll();
});
$('#presets').addEventListener('dblclick', (e) => {
  const b = e.target.closest('.preset'); if (!b) return;
  const i = +b.dataset.i, sp = b.querySelector('span');
  const inp = document.createElement('input'); inp.value = S.names[i]; inp.maxLength = 18;
  sp.replaceWith(inp); inp.focus(); inp.select();
  const done = () => { S.names[i] = inp.value.trim() || S.names[i]; sv('cuberig.names', S.names); renderPresets(); };
  inp.addEventListener('blur', done); inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') inp.blur(); if (ev.key === 'Escape') { inp.value = S.names[i]; inp.blur(); } });
});

// ── Tablero ───────────────────────────────────────────────────────────────
const isOn = (fx) => !fx.sw || P()[fx.sw] === 1;
const rot = (key) => { const p = PARAMS[key], t = (P()[key] - p.min) / (p.max - p.min || 1); return (-135 + t * 270).toFixed(0) + 'deg'; };

function fxHtml(fx) {
  if (fx.kind === 'amp') {
    return `<button type="button" class="fx is-on" data-fx="amp" aria-label="Amplificador"><div class="ampbox"><div class="ampbox-top"><span>Amp</span><span class="led"></span></div>
      <div class="ampbox-grill"><b data-ref="amp-name">${esc(AMP_MODELS[P().type])}</b><small>Ganancia ${P().gain} · Tono ${P().tone}</small></div></div></button>`;
  }
  if (fx.kind === 'cab') {
    return `<button type="button" class="fx is-on" data-fx="cab" aria-label="Gabinete"><div class="cabbox"><span class="cone"></span><b data-ref="cab-name">${esc(cabLabel())}</b></div></button>`;
  }
  return `<button type="button" class="fx${isOn(fx) ? ' is-on' : ''}" data-fx="${fx.id}" style="--c:${fx.color}" aria-label="${esc(fx.name)}">
    <div class="stomp"><span class="led"></span><div class="minis">${fx.params.map((k) => `<span class="mini" data-k="${k}" style="--r:${rot(k)}"></span>`).join('')}</div>
    <span class="label">${esc(fx.name)}</span><span class="switch" data-toggle="${fx.id}" role="button" aria-label="Encender o apagar ${esc(fx.name)}"></span></div></button>`;
}
function renderChain() {
  $('#chain').innerHTML = `<span class="jack" data-jack="in"><i></i>IN</span>${EFFECTS.map(fxHtml).join('')}<span class="jack" data-jack="out"><i></i>OUT</span>`;
  paintSel();
  requestAnimationFrame(drawCables);
}
function paintChain() {
  // Actualiza sin rehacer (las perillas mini, el LED, los nombres).
  const c = $('#chain');
  for (const fx of EFFECTS) {
    const el = c.querySelector(`[data-fx="${fx.id}"]`); if (!el) continue;
    el.classList.toggle('is-on', isOn(fx));
    el.querySelectorAll('.mini').forEach((m) => m.style.setProperty('--r', rot(m.dataset.k)));
  }
  const an = c.querySelector('[data-ref="amp-name"]'); if (an) { an.textContent = AMP_MODELS[P().type]; an.nextElementSibling.textContent = `Ganancia ${P().gain} · Tono ${P().tone}`; }
  const cn = c.querySelector('[data-ref="cab-name"]'); if (cn) cn.textContent = cabLabel();
}
function paintSel() { $('#chain').querySelectorAll('.fx').forEach((b) => b.classList.toggle('sel', b.dataset.fx === S.sel)); }
function drawCables() {
  const board = $('#board'), svg = $('#cables');
  const br = board.getBoundingClientRect();
  const nodes = [...$('#chain').children];
  const W = board.scrollWidth, H = board.scrollHeight;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.width = W + 'px'; svg.style.height = H + 'px';
  let d = '';
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i].getBoundingClientRect(), b = nodes[i + 1].getBoundingClientRect();
    const ay = (nodes[i].dataset.jack ? a.top + 11 : a.top + a.height / 2) - br.top + board.scrollTop;
    const by = (nodes[i + 1].dataset.jack ? b.top + 11 : b.top + b.height / 2) - br.top + board.scrollTop;
    const ax = a.right - br.left + board.scrollLeft, bx = b.left - br.left + board.scrollLeft;
    const mx = (ax + bx) / 2;
    d += `M${ax} ${ay} C${mx} ${ay} ${mx} ${by} ${bx} ${by} `;
  }
  svg.innerHTML = `<path d="${d}"/>`;
}
window.addEventListener('resize', () => requestAnimationFrame(drawCables));
// El tablero cambia de alto al elegir otro efecto (el panel de abajo crece o encoge): cables al día.
new ResizeObserver(() => requestAnimationFrame(drawCables)).observe(document.getElementById('board'));
$('#chain').addEventListener('click', (e) => {
  const t = e.target.closest('[data-toggle]');
  if (t) { e.stopPropagation(); const fx = EFFECTS.find((f) => f.id === t.dataset.toggle); change(fx.sw, isOn(fx) ? 0 : 1); if (S.sel === fx.id) renderDetail(); return; }
  const b = e.target.closest('[data-fx]'); if (!b) return;
  S.sel = b.dataset.fx; paintSel(); renderDetail();
});

// ── IR importada ──────────────────────────────────────────────────────────
const cabLabel = () => (S.ir?.onPedal ? S.ir.name : CABS[P().ir]);
const shortName = (n) => n.replace(/\.wav$/i, '').slice(0, 28);

function irGraph(samples) {
  // Respuesta en frecuencia (40 Hz–20 kHz, 0 a −42 dB) y la forma de onda debajo.
  const W = 520, H = 112, top = 6, bot = 20, R = response(samples, 140);
  const x = (f) => (Math.log(f / 40) / Math.log(20000 / 40)) * W;
  const y = (db) => top + Math.min(1, Math.max(0, -db / 42)) * (H - top - bot);
  const line = R.map((o, i) => `${i ? 'L' : 'M'}${x(o.f).toFixed(1)} ${y(o.db).toFixed(1)}`).join(' ');
  const grid = [100, 1000, 10000].map((f) => `<line x1="${x(f)}" x2="${x(f)}" y1="${top}" y2="${H - bot}"/><text x="${x(f) + 4}" y="${H - 8}">${f >= 1000 ? f / 1000 + ' kHz' : f + ' Hz'}</text>`).join('')
    + [-12, -24, -36].map((d) => `<line x1="0" x2="${W}" y1="${y(d)}" y2="${y(d)}"/>`).join('');
  let peak = 0; for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const wv = Array.from(samples, (v, i) => `${i ? 'L' : 'M'}${(i / (samples.length - 1) * W).toFixed(1)} ${(22 - (v / (peak || 1)) * 20).toFixed(1)}`).join(' ');
  return `<svg class="irg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Respuesta en frecuencia de la IR"><g class="grid">${grid}</g>
      <path class="fill" d="${line} L${W} ${H - bot} L0 ${H - bot} Z"/><path class="curve" d="${line}"/></svg>
    <svg class="irw" viewBox="0 0 ${W} 44" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="${W}" y1="22" y2="22"/><path d="${wv}"/></svg>`;
}

function irPanelHtml() {
  const ir = S.ir;
  if (!ir) {
    const n = P().ir, rec = n > 0 ? S.cabIrs[n - 1] : null;
    const graph = n === 0
      ? '<div class="irph">Sin IR: la pedalera no simula gabinete (útil si vas a un ampli de verdad o usas tu propia simulación).</div>'
      : rec && !rec.empty ? irGraph(rec.samples)
      : `<div class="irph">${S.cabLoading != null ? 'Leyendo las IR de la pedalera… ' + Math.round(S.cabLoading * 100) + ' %' : dev.state.connected ? 'Este gabinete está vacío' : 'Conecta la pedalera para ver su IR'}</div>`;
    return `<div class="irpanel">
      <div class="irpanel-main"><div class="irpanel-head"><div><b>${esc(CABS[n])}</b><span>${n === 0 ? 'Gabinete apagado' : rec && !rec.empty ? `Guardada en la pedalera · ${rec.flag === 1 ? 'de fábrica' : 'tuya'} · distancia ${Math.round(rec.distance * 100)} %` : 'Guardada en la pedalera'}</span></div></div>${graph}</div>
      <div class="irpanel-side"><b class="irside-t">Usa tu propia IR</b><span class="note">Un WAV de gabinete (TONE3000, Celestion, OwnHammer…). CubeRig lo pasa a 48 kHz y lo ajusta a las 512 muestras de la pedalera. También puedes arrastrarlo a la ventana.</span>
        <button type="button" class="btn btn-primary" data-ir="pick">Importar WAV…</button>
        ${rec && !rec.empty ? '<button type="button" class="btn btn-ghost" data-ir="export">Exportar esta IR (WAV)</button>' : ''}</div></div>`;
  }
  const p = ir.prep, pct = (v) => (v * 100).toFixed(1).replace('.', ',') + ' %';
  const src = `${(p.sourceRate / 1000).toString().replace('.', ',')} kHz · ${p.sourceBits} bits · ${p.sourceChannels === 1 ? 'mono' : p.sourceChannels + ' canales (se usa el 1.º)'} · ${Math.round(p.sourceMs)} ms`;
  const fix = [p.resampled ? 'pasada a 48 kHz' : 'ya estaba a 48 kHz', p.minPhase ? 'optimizada (fase mínima)' : 'recorte directo', 'pico a 0 dB'].join(' · ');
  const sending = ir.sending != null;
  return `<div class="irpanel">
    <div class="irpanel-main">
      <div class="irpanel-head"><div><b title="${esc(ir.name)}">${esc(shortName(ir.name))}</b><span>${esc(src)}</span></div>
        <span class="irtag${ir.onPedal ? ' on' : ''}">${ir.onPedal ? 'Sonando en la pedalera' : 'Sin enviar'}</span></div>
      ${irGraph(p.samples)}
      <div class="irstats"><span>Conserva <b>${pct(p.kept)}</b> de la energía en 10,7 ms</span><span>${esc(fix)}</span></div>
    </div>
    <div class="irpanel-side">
      <label class="irsel">Ajuste <select data-ir="mode">
        <option value="auto"${ir.mode === 'auto' ? ' selected' : ''}>Automático</option>
        <option value="min"${ir.mode === 'min' ? ' selected' : ''}${p.canMinPhase ? '' : ' disabled'}>Fase mínima</option>
        <option value="lin"${ir.mode === 'lin' ? ' selected' : ''}>Recorte directo</option></select></label>
      <label class="irdist">Distancia <input type="range" min="0" max="100" value="${ir.distance}" data-ir="dist"><output>${ir.distance} %</output></label>
      <button type="button" class="btn btn-primary" data-ir="send"${dev.state.connected && !sending ? '' : ' disabled'}>${sending ? 'Enviando… ' + Math.round(ir.sending * 100) + ' %' : ir.onPedal ? 'Volver a enviar' : 'Probar en la pedalera'}</button>
      <div class="irbtns"><button type="button" class="btn btn-ghost" data-ir="pick">Otra IR…</button><button type="button" class="btn btn-ghost" data-ir="clear">Quitar</button></div>
      <span class="note">${dev.state.connected ? 'Es una prueba, no se guarda: al cambiar de gabinete o apagar la pedalera vuelve la IR guardada.' : 'Conecta la pedalera para probarla.'}</span>
    </div></div>`;
}

async function loadIrFile(file) {
  try {
    if (file.size > 20 * 1024 * 1024) throw new Error('Archivo demasiado grande para una IR');
    const wav = parseWav(new Uint8Array(await file.arrayBuffer()));
    S.ir = { name: file.name, wav, mode: 'auto', distance: 50, onPedal: false, sending: null, prep: prepareIr(wav) };
    S.sel = 'cab'; paintSel(); renderDetail(); paintChain();
    toast(`IR «${shortName(file.name)}» lista` + (dev.state.connected ? ': pulsa «Probar en la pedalera»' : ''));
  } catch (err) { toast('No se pudo leer la IR: ' + err.message, true); }
}
function reprepIr() {
  const ir = S.ir; if (!ir) return;
  ir.prep = prepareIr(ir.wav, { minPhase: ir.mode === 'auto' ? 'auto' : ir.mode === 'min' });
}
async function sendIr() {
  const ir = S.ir; if (!ir || !dev.state.connected || ir.sending != null) return;
  ir.sending = 0; renderDetail();
  let last = 0;
  try {
    await dev.previewIr(livePayload(ir.prep.samples, ir.distance / 100), (f) => {
      ir.sending = f;
      const now = performance.now(); if (now - last > 120) { last = now; const b = document.querySelector('[data-ir="send"]'); if (b) b.textContent = 'Enviando… ' + Math.round(f * 100) + ' %'; }
    });
    ir.onPedal = true; toast('IR sonando en la pedalera');
  } catch (err) { toast('No se pudo enviar la IR: ' + err.message, true); }
  ir.sending = null; renderDetail(); paintChain();
}
$('#ir-file').addEventListener('change', (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) loadIrFile(f); });
// Arrastrar un WAV a la ventana también lo carga.
window.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) e.preventDefault(); });
window.addEventListener('drop', (e) => { const f = e.dataTransfer?.files?.[0]; if (!f) return; e.preventDefault(); if (/\.wav$/i.test(f.name)) loadIrFile(f); else toast('Arrastra un archivo .wav', true); });

// ── Panel del efecto ──────────────────────────────────────────────────────
function renderDetail() {
  const fx = EFFECTS.find((f) => f.id === S.sel);
  const d = $('#detail');
  const models = fx.model ? (fx.model === 'type' ? AMP_MODELS : CABS) : null;
  d.innerHTML = `<div class="detail-info"><small>Efecto</small><h2>${esc(fx.name)}</h2><p>${esc(fx.desc)}</p>
      ${fx.sw ? `<button type="button" class="onoff${isOn(fx) ? ' on' : ''}" data-onoff="${fx.id}">${isOn(fx) ? 'Encendido' : 'Apagado'}</button>` : ''}</div>
    <div class="detail-ctl"><div class="knobs" data-ref="knobs"></div>
      ${models ? `<div class="models"><span>${fx.model === 'type' ? 'Modelo' : 'Gabinete'}</span>${models.map((m, i) => `<button type="button" class="chip${P()[fx.model] === i ? ' on' : ''}" data-model="${i}">${esc(m)}</button>`).join('')}</div>` : ''}
      ${fx.id === 'amp' ? '<span class="note">Nombres de los modelos provisionales: compáralos con la pedalera y dime cuál es cuál.</span>' : ''}
      ${fx.id === 'cab' ? irPanelHtml() : ''}</div>`;
  const kEl = d.querySelector('[data-ref="knobs"]');
  for (const k of fx.params) {
    const kb = knob({ key: k, label: PARAMS[k].name, onInput: (v) => change(k, v) });
    kb.set(P()[k]); kEl.append(kb.el);
  }
  d.querySelectorAll('[data-model]').forEach((b) => b.addEventListener('click', () => {
    // Al elegir un gabinete la pedalera carga esa IR guardada: la de prueba deja de sonar.
    if (fx.model === 'ir' && S.ir?.onPedal) { S.ir.onPedal = false; dev.setLive(S.cur, 'ir', +b.dataset.model); }
    change(fx.model, +b.dataset.model); renderDetail();
  }));
  d.querySelectorAll('[data-ir="pick"]').forEach((b) => b.addEventListener('click', () => $('#ir-file').click()));
  d.querySelector('[data-ir="send"]')?.addEventListener('click', sendIr);
  d.querySelector('[data-ir="export"]')?.addEventListener('click', () => {
    const n = P().ir, rec = S.cabIrs[n - 1]; if (!rec) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([toWav(rec.samples)], { type: 'audio/wav' }));
    a.download = `Cube Baby - Cab ${n}.wav`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  d.querySelector('[data-ir="clear"]')?.addEventListener('click', () => {
    if (S.ir?.onPedal) { dev.setLive(S.cur, 'ir', P().ir); toast('Vuelve a sonar ' + CABS[P().ir]); }
    S.ir = null; renderDetail(); paintChain();
  });
  d.querySelector('[data-ir="mode"]')?.addEventListener('change', (e) => { S.ir.mode = e.target.value; reprepIr(); renderDetail(); if (S.ir.onPedal) sendIr(); });
  const dist = d.querySelector('[data-ir="dist"]');
  dist?.addEventListener('input', () => { S.ir.distance = +dist.value; dist.nextElementSibling.textContent = dist.value + ' %'; });
  dist?.addEventListener('change', () => { if (S.ir.onPedal) sendIr(); });
  d.querySelector('[data-onoff]')?.addEventListener('click', () => { change(fx.sw, isOn(fx) ? 0 : 1); renderDetail(); });
}

// ── Estado y acciones ─────────────────────────────────────────────────────
function paintDirty() { const d = dirty(); $('#dirty').hidden = !d; $('#btn-save').disabled = !dev.state.connected || !d; $('#btn-revert').disabled = !d; }
function paintStatus() {
  const c = dev.state.connected;
  $('#status-dot').classList.toggle('on', c);
  $('#status-name').textContent = c ? 'Cube Baby' : 'Sin pedal';
  $('#status-sub').textContent = c ? `${dev.state.name} · ${dev.state.port}` : (dev.state.error || 'Modo demo');
  $('#demo-bar').hidden = c;
  $('#btn-connect').textContent = c ? 'Volver a leer' : 'Conectar';
  paintDirty();
}
let toastT = 0;
function toast(msg, err = false) { const t = $('#toast'); t.textContent = msg; t.classList.toggle('err', err); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }

async function connectAndRead() {
  $('#btn-connect').disabled = true;
  try {
    const ok = dev.state.connected || await dev.connect();
    if (!ok) { toast(dev.state.error || 'No se encontró la pedalera', true); return; }
    const raw = await dev.readPresets();
    S.saved = raw.map(decodePreset);
    S.presets = raw.map(decodePreset);
    renderAll();
    toast('Pedalera conectada: presets leídos');
    readCabs();
  } catch (err) { toast(err.message, true); }
  finally { $('#btn-connect').disabled = false; paintStatus(); }
}
// Lee las 8 IR guardadas (unos 20 s, sin bloquear la edición) y guarda una copia la primera vez.
let cabsBusy = false;
async function readCabs() {
  if (cabsBusy || !dev.state.connected) return;
  cabsBusy = true; S.cabIrs = [];
  const raw = [];
  try {
    for (let n = 0; n < 8; n++) {
      const bytes = await dev.readIrSlot(n, (f) => { S.cabLoading = (n + f) / 8; if (S.sel === 'cab' && !S.ir) paintCabProgress(); });
      raw.push(bytes); S.cabIrs[n] = parseIrRecord(bytes);
      if (S.sel === 'cab' && !S.ir && P().ir === n + 1) renderDetail();
    }
    if (!localStorage.getItem('cuberig.irBackup')) {
      sv('cuberig.irBackup', { at: new Date().toISOString(), slots: raw.map((b) => btoa(String.fromCharCode(...b))) });
      toast('Copia de seguridad de las 8 IR de la pedalera guardada en este equipo');
    }
  } catch (err) { toast('No se pudieron leer las IR de la pedalera: ' + err.message, true); }
  S.cabLoading = null; cabsBusy = false;
  if (S.sel === 'cab') renderDetail();
}
function paintCabProgress() { const ph = document.querySelector('.irph'); if (ph && S.cabLoading != null && /Leyendo/.test(ph.textContent)) ph.textContent = 'Leyendo las IR de la pedalera… ' + Math.round(S.cabLoading * 100) + ' %'; }
$('#btn-connect').addEventListener('click', connectAndRead);
$('#btn-save').addEventListener('click', async () => {
  if (!dev.state.connected) return;
  $('#btn-save').disabled = true;
  try {
    await dev.saveAll(S.presets.map(encodePreset));
    const back = await dev.readPresets();
    const ok = back.every((b, i) => JSON.stringify(b) === JSON.stringify(encodePreset(S.presets[i])));
    S.saved = back.map(decodePreset);
    toast(ok ? 'Guardado en la pedalera' : 'Guardado, pero la pedalera devolvió valores distintos: revísalo', !ok);
  } catch (err) { toast('No se pudo guardar: ' + err.message, true); }
  paintDirty();
});
$('#btn-revert').addEventListener('click', () => {
  // Vuelve a lo guardado y lo manda en vivo a la pedalera (solo lo que cambió).
  S.presets.forEach((p, i) => { for (const k of Object.keys(PARAMS)) if (p[k] !== S.saved[i][k]) dev.setLive(i, k, S.saved[i][k]); });
  S.presets = S.saved.map((p) => ({ ...p }));
  renderAll(); toast('Cambios descartados');
});
$('#btn-factory').addEventListener('click', () => {
  S.presets = FACTORY.map(decodePreset);
  S.presets.forEach((p, i) => { for (const k of Object.keys(PARAMS)) dev.setLive(i, k, p[k]); });
  renderAll(); toast('Presets de fábrica cargados (pulsa «Guardar en la pedalera» para dejarlos)');
});
$('#btn-ir').addEventListener('click', () => $('#ir-file').click());
$('#btn-library').addEventListener('click', () => toast('Mis presets: llega en el siguiente paso'));

dev.onDevice((e) => {
  if (e.type === 'state') { paintStatus(); if (S.sel === 'cab') renderDetail(); }
  if (e.type === 'error') toast(e.message, true);
  // Para averiguar si la pedalera avisa cuando se gira una perilla (se ve en la consola).
  if (e.type === 'unsolicited') console.log('pedalera →', e.cmd.toString(16), e.payload.map((b) => b.toString(16).padStart(2, '0')).join(' '));
});

function renderAll() { renderPresets(); renderChain(); renderDetail(); paintDirty(); }
renderAll(); paintStatus();
// Al abrir: intenta conectar sola (si la pedalera está enchufada).
connectAndRead();
