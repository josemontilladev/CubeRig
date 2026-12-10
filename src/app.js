// ─────────────────────────────────────────────────────────────────────────
// CubeRig: el editor. Tablero de pedales (IN → Amp → Cab → Mod → Delay → Reverb →
// OUT), pestañas con los 3 presets de la pedalera y panel con las perillas del
// efecto elegido. Cada perilla cambia la pedalera en vivo; «Guardar» lo deja
// grabado en su memoria. Sin pedal funciona en modo demo.
// ─────────────────────────────────────────────────────────────────────────

import { PARAMS, EFFECTS, AMP_MODELS, CABS, FACTORY, WORSHIP, NEUTRAL, isNeutral, decodePreset, encodePreset, clampParam, PRESET_COUNT, modLabel } from './model.js';
import * as dev from './device.js';
import { fitChain } from './fit.js';
import { stompHtml, ampHtml, cabHtml, cablesSvg, CAT, VIEW, setView } from './gear.js';
import { icon } from './icons.js';
import { confirmDialog, initSelects } from './ui.js';
import { knob as knobBase } from './knob.js';
import { irGraph } from './irgraph.js';
import { initLaptop, importDropped } from './laptop.js';
import { initRemote } from './remote.js';
import { initPedalMonitor } from './pedalmon.js';
import { parseWav, prepareIr, livePayload, romRecord, response, parseIrRecord, toWav, base64ToFloats } from './ir.js';

const $ = (s) => document.querySelector(s);
const ld = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } };
const sv = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LETTERS = ['A', 'B', 'C'];
let cabsBusy = false; // leyendo las 8 IR de la pedalera

const S = {
  presets: FACTORY.map((b) => decodePreset(b)),   // lo que se edita
  saved: FACTORY.map((b) => decodePreset(b)),     // lo que tiene guardado la pedalera
  names: ld('cuberig.names', ['Limpio', 'Crunch', 'Lead']),
  cur: 0,
  sel: 'amp',
  ir: null,          // IR importada: { name, wav, prep, mode, distance, onPedal, sending }
  cabIrs: [],        // las 8 IR guardadas en la pedalera, leídas al conectar
  cabRaw: [],        // sus bytes tal cual (para saber si un hueco cambió respecto a la copia original)
  irSave: null,      // guardado en curso { n, f, phase }
  irSlot: 0,         // hueco elegido para guardar la IR importada
  libIrs: null,      // IR de la biblioteca (las descargadas o cargadas en modo portátil)
  cabLoading: null,  // progreso de esa lectura (0–1) o null
};
const P = () => S.presets[S.cur];
const dirty = () => S.presets.some((p, i) => JSON.stringify(encodePreset(p)) !== JSON.stringify(encodePreset(S.saved[i])));

// ── Perilla (de la pedalera) ──────────────────────────────────────────────
function knob({ key, label, onInput }) {
  const p = PARAMS[key];
  return knobBase({ label, onInput, spec: { min: p.min, max: p.max, fmt: key === 'mod' ? modLabel : undefined, center: key === 'mod' ? 7.5 : undefined } });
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

// Subtítulo de cada bloque: lo esencial de sus ajustes.
const fxSub = (fx) => (fx.id === 'mod' ? modLabel(P().mod) : fx.id === 'delay' ? `Tiempo ${P().time} · Rep. ${P().fb}` : fx.id === 'reverb' ? `Nivel ${P().reverb}` : '');
function fxHtml(fx) {
  const knobs = fx.params.map((k) => ({ k, r: rot(k) }));
  if (fx.kind === 'amp') return ampHtml({ on: isOn(fx), title: AMP_MODELS[P().type], sub: `Ganancia ${P().gain} · Tono ${P().tone}`, refs: true, knobs, brand: 'Cube Amp' });
  if (fx.kind === 'cab') return cabHtml({ on: isOn(fx), name: cabLabel(), refs: true, empty: P().ir === 0 });
  return stompHtml({ id: fx.id, name: fx.name, on: isOn(fx), sub: fxSub(fx), knobs });
}
function renderChain() {
  $('#chain').innerHTML = `<span class="endcap" data-jack="in"><span class="cap-anchor">${icon('in')}<b>In</b></span></span>${EFFECTS.map(fxHtml).join('')}<span class="endcap" data-jack="out"><span class="cap-anchor">${icon('out')}<b>Out</b></span></span>`;
  paintSel();
  requestAnimationFrame(drawCables);
}
function paintChain() {
  // Actualiza sin rehacer (las perillas mini, el LED, los nombres).
  const c = $('#chain');
  for (const fx of EFFECTS) {
    const el = c.querySelector(`[data-fx="${fx.id}"]`); if (!el) continue;
    el.classList.toggle('is-on', isOn(fx));
    const sb = el.querySelector('.blk-sub b, .plate small'); if (sb && fx.kind === 'stomp') sb.textContent = fxSub(fx);
    el.querySelectorAll('.mini').forEach((m) => m.style.setProperty('--r', rot(m.dataset.k)));
  }
  const an = c.querySelector('[data-ref="amp-name"]'); if (an) { an.textContent = AMP_MODELS[P().type]; an.nextElementSibling.textContent = `Ganancia ${P().gain} · Tono ${P().tone}`; }
  const cn = c.querySelector('[data-ref="cab-name"]'); if (cn) { cn.textContent = cabLabel(); cn.parentElement.classList.toggle('empty', P().ir === 0); }
}
function paintSel() { $('#chain').querySelectorAll('.fx').forEach((b) => b.classList.toggle('sel', b.dataset.fx === S.sel)); }
function drawCables() {
  const board = $('#board'), svg = $('#cables');
  const br = board.getBoundingClientRect();
  const nodes = [...$('#chain').children];
  svg.style.width = svg.style.height = '0'; fitChain(board, $('#chain')); const W = board.scrollWidth, H = board.scrollHeight;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.width = W + 'px'; svg.style.height = H + 'px';
  svg.innerHTML = cablesSvg(board, $('#chain'));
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

// ── Huecos de IR de la pedalera ───────────────────────────────────────────
const irNames = () => ld('cuberig.irNames', {});
const toB64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const fromB64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
function slotLabel(n) {
  const rec = S.cabIrs[n - 1], nm = irNames()[n];
  return `Cab ${n}` + (nm ? ' · ' + shortName(nm) : rec ? (rec.empty ? ' · vacío' : rec.flag === 1 ? ' · de fábrica' : ' · tuya') : '');
}
/** La IR que tenía el hueco la primera vez que CubeRig leyó la pedalera. */
function originalSlot(n) { const t = ld('cuberig.irBackup', null)?.slots?.[n - 1]; return t ? fromB64(t) : null; }
function slotChanged(n) {
  const o = originalSlot(n), r = S.cabRaw[n - 1];
  return !!(o && r && (o.length !== r.length || o.some((b, i) => b !== r[i])));
}
function saveText() {
  const v = S.irSave; if (!v) return '';
  return v.phase === 'copia' ? 'Copiando la actual…' : v.phase === 'borrando' ? 'Preparando el hueco…' : v.phase === 'comprobando' ? 'Comprobando… ' + Math.round(v.f * 100) + ' %' : 'Guardando… ' + Math.round(v.f * 100) + ' %';
}
/** Guarda un registro de IR en el hueco n (1–8) y apunta lo que había para poder volver atrás. */
async function writeSlot(n, record, name) {
  if (S.irSave || !dev.state.connected) return false;
  S.irSave = { n, f: 0, phase: 'copia' }; renderDetail();
  let last = 0, ok = false;
  try {
    const before = await dev.saveIrSlot(n - 1, record, (f, phase) => {
      S.irSave.f = f; S.irSave.phase = phase;
      const now = performance.now(); if (now - last > 150) { last = now; const b = document.querySelector('[data-ir="save"], [data-ir="restore"]'); if (b) b.textContent = saveText(); }
    });
    const hist = ld('cuberig.irSlotHistory', []); hist.unshift({ at: new Date().toISOString(), slot: n, before: toB64(before) }); sv('cuberig.irSlotHistory', hist.slice(0, 12));
    S.cabRaw[n - 1] = Uint8Array.from(record); S.cabIrs[n - 1] = parseIrRecord(record);
    const names = irNames(); if (name) names[n] = name; else delete names[n]; sv('cuberig.irNames', names);
    ok = true;
  } catch (err) { toast('No se pudo guardar la IR: ' + err.message, true); }
  S.irSave = null;
  return ok;
}
async function saveImportedIr() {
  const ir = S.ir, n = S.irSlot || P().ir || 8; if (!ir) return;
  if (!await confirmDialog({ icon: 'save', title: `Guardar en Cab ${n}`, text: `«${shortName(ir.name)}» sustituye la IR que hay ahora en ese hueco de la pedalera. CubeRig guarda una copia para que puedas volver a la original. Tarda unos 10 segundos.`, ok: 'Guardar' })) return;
  const ok = await writeSlot(n, romRecord(ir.prep.samples, ir.distance / 100), ir.name);
  if (ok) {
    S.ir = null; P().ir = n; dev.setLive(S.cur, 'ir', n); paintDirty();
    toast(`Guardada en Cab ${n}: ya suena sin el PC. Pulsa «Guardar» para que el preset ${LETTERS[S.cur]} use siempre Cab ${n}.`);
  }
  renderDetail(); paintChain();
}
async function restoreSlot(n) {
  const o = originalSlot(n); if (!o) return;
  if (!await confirmDialog({ icon: 'undo', title: `Restaurar Cab ${n}`, text: `Vuelve a poner en Cab ${n} la IR que traía la pedalera.`, ok: 'Restaurar' })) return;
  const ok = await writeSlot(n, o, null);
  if (ok) { dev.setLive(S.cur, 'ir', P().ir); toast(`Cab ${n} vuelve a tener su IR original`); }
  renderDetail(); paintChain();
}
async function loadLibIrs() {
  const E = window.cuberigEngine; if (!E?.libList) { S.libIrs = []; return; }
  try { S.libIrs = (await E.libList()).filter((x) => x.kind === 'ir'); } catch (_) { S.libIrs = []; }
  if (S.sel === 'cab') renderDetail();
}
async function useLibIr(key, autoSend = false) {
  const it = S.libIrs?.find((x) => x.key === key); if (!it) return;
  try {
    const b64 = await window.cuberigEngine.libGet('ir', key); if (!b64) throw new Error('no está en la biblioteca');
    const wav = { samples: base64ToFloats(b64), rate: 48000, bits: 32, channels: 1 };
    S.ir = { name: it.name || 'IR de la biblioteca', wav, mode: 'auto', distance: 50, onPedal: false, sending: null, prep: prepareIr(wav) };
    renderDetail(); paintChain();
    // Recién descargada de TONE3000: suena ya en la pedalera (solo prueba, no guarda nada).
    if (autoSend && dev.state.connected && !S.irSave) {
      if (!cabsBusy) { sendIr(); return; }
      S.sendAfterRead = true; toast(`IR «${shortName(S.ir.name)}» lista: sonará en la pedalera en cuanto termine de leer sus IR`); return;
    }
    toast(`IR «${shortName(S.ir.name)}» lista` + (dev.state.connected ? ': pruébala o guárdala en la pedalera' : ''));
  } catch (err) { toast('No se pudo abrir la IR: ' + err.message, true); }
}
const libSelect = () => (S.libIrs?.length
  ? `<label class="irsel">Biblioteca <select data-ir="lib"><option value="">Elige una IR…</option>${S.libIrs.slice(0, 200).map((x) => `<option value="${esc(x.key)}">${esc(shortName(x.name || x.key))}</option>`).join('')}</select></label>` : '');

function irPanelHtml() {
  const ir = S.ir;
  if (!ir) {
    const n = P().ir, rec = n > 0 ? S.cabIrs[n - 1] : null;
    const graph = n === 0
      ? '<div class="irph">Sin IR: la pedalera no simula gabinete (útil si vas a un ampli de verdad o usas tu propia simulación).</div>'
      : rec && !rec.empty ? irGraph(rec.samples)
      : `<div class="irph">${S.cabLoading != null ? 'Leyendo las IR de la pedalera… ' + Math.round(S.cabLoading * 100) + ' %' : dev.state.connected ? 'Este gabinete está vacío' : 'Conecta la pedalera para ver su IR'}</div>`;
    return `<div class="irpanel">
      <div class="irpanel-main"><div class="irpanel-head"><div><b>${esc(CABS[n])}</b><span>${n === 0 ? 'Gabinete apagado' : rec && !rec.empty ? `Guardada en la pedalera · ${irNames()[n] ? esc(shortName(irNames()[n])) : rec.flag === 1 ? 'de fábrica' : 'tuya'} · distancia ${Math.round(rec.distance * 100)} %` : 'Guardada en la pedalera'}</span></div></div>${graph}</div>
      <div class="irpanel-side"><b class="irside-t" title="Un WAV de gabinete. CubeRig lo ajusta a la pedalera; también puedes arrastrarlo aquí.">Usa tu propia IR</b>
        <button type="button" class="btn btn-primary" data-ir="pick" title="Un WAV de gabinete. CubeRig lo ajusta a la pedalera; también puedes arrastrarlo aquí.">Importar tu IR (WAV)…</button>
        ${libSelect()}
        <div class="irbtns"><button type="button" class="btn btn-ghost btn-t3k" data-ir="store" title="Buscar y descargar IR en TONE3000"><img class="t3k" src="t3k.svg" alt="TONE3000">Descargar</button>${rec && !rec.empty ? `<button type="button" class="btn btn-ghost" data-ir="export" title="Exportar esta IR (WAV)">${icon('download')}Exportar</button>` : ''}</div>
        ${n > 0 && slotChanged(n) ? `<button type="button" class="btn btn-ghost" data-ir="restore" data-n="${n}"${dev.state.connected && !S.irSave ? '' : ' disabled'}>${S.irSave ? saveText() : 'Volver a la IR original'}</button>` : ''}</div></div>`;
  }
  const p = ir.prep, pct = (v) => (v * 100).toFixed(1).replace('.', ',') + ' %';
  const src = `${(p.sourceRate / 1000).toString().replace('.', ',')} kHz · ${p.sourceBits} bits · ${p.sourceChannels === 1 ? 'mono' : p.sourceChannels + ' canales (se usa el 1.º)'} · ${Math.round(p.sourceMs)} ms`;
  const fix = [p.resampled ? 'pasada a 48 kHz' : 'ya estaba a 48 kHz', p.minPhase ? 'optimizada (fase mínima)' : 'recorte directo', 'pico a 0 dB'].join(' · ');
  const sending = ir.sending != null;
  const slotPick = S.irSlot || P().ir || 8;
  const canSave = dev.state.connected && !sending && !S.irSave && !cabsBusy;
  return `<div class="irpanel">
    <div class="irpanel-main">
      <div class="irpanel-head"><div><b title="${esc(ir.name)}">${esc(shortName(ir.name))}</b><span title="${esc(src + ' · ' + fix + ' · conserva ' + pct(p.kept) + ' de la energía en 10,7 ms')}">${esc(src)} · conserva <b class="irkept">${pct(p.kept)}</b></span></div>
        <span class="irtag${ir.onPedal ? ' on' : ''}">${ir.onPedal ? 'Sonando en la pedalera' : 'Sin probar'}</span></div>
      ${irGraph(p.samples)}
    </div>
    <div class="irpanel-side">
      <label class="irsel">Ajuste <select data-ir="mode">
        <option value="auto"${ir.mode === 'auto' ? ' selected' : ''}>Automático</option>
        <option value="min"${ir.mode === 'min' ? ' selected' : ''}${p.canMinPhase ? '' : ' disabled'}>Fase mínima</option>
        <option value="lin"${ir.mode === 'lin' ? ' selected' : ''}>Recorte directo</option></select></label>
      <label class="irdist">Distancia <input type="range" min="0" max="100" value="${ir.distance}" data-ir="dist"><output>${ir.distance} %</output></label>
      <button type="button" class="btn btn-ghost btn-try" data-ir="send"${dev.state.connected && !sending && !S.irSave ? '' : ' disabled'}>${icon('out')}${sending ? 'Enviando… ' + Math.round(ir.sending * 100) + ' %' : ir.onPedal ? 'Volver a enviar' : 'Probar en la pedalera'}</button>
      <div class="irbtns"><button type="button" class="btn btn-text" data-ir="pick">${icon('folder')}Otra IR…</button><button type="button" class="btn btn-text" data-ir="clear">${icon('trash')}Quitar</button></div>
      <div class="irsave"><b class="irside-t">Guardar en la pedalera</b>
        <div class="irsave-row"><select data-ir="slot" aria-label="Hueco de la pedalera">${[1, 2, 3, 4, 5, 6, 7, 8].map((k) => `<option value="${k}"${k === slotPick ? ' selected' : ''}>${esc(slotLabel(k))}</option>`).join('')}</select>
        <button type="button" class="btn btn-primary" data-ir="save" title="«Probar» no guarda. «Guardar» la deja en la pedalera, también sin el PC."${canSave ? '' : ' disabled'}>${S.irSave ? saveText() : 'Guardar'}</button></div>
        ${!dev.state.connected ? '<span class="note">Conecta la pedalera para probarla o guardarla.</span>' : cabsBusy ? `<span class="note">Leyendo las IR de la pedalera… ${Math.round((S.cabLoading || 0) * 100)} %</span>` : ''}</div>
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
window.addEventListener('drop', (e) => { if (document.body.classList.contains('mode-laptop')) return; const fl = [...(e.dataTransfer?.files || [])], f = fl[0]; if (!f) return; e.preventDefault(); if (fl.length === 1 && /\.wav$/i.test(f.name)) loadIrFile(f); else importDropped(fl); });

// ── Panel del efecto ──────────────────────────────────────────────────────
function renderDetail() {
  const fx = EFFECTS.find((f) => f.id === S.sel);
  const d = $('#detail'); d.style.setProperty('--kc', CAT[fx.id]?.color || '#f0b24a');
  const models = fx.model ? (fx.model === 'type' ? AMP_MODELS : CABS) : null;
  d.innerHTML = `<div class="detail-info"><small>Efecto</small><h2>${icon(CAT[fx.id]?.icon || 'gate')}${esc(fx.name)}</h2><p>${esc(fx.desc)}</p>
      ${fx.sw ? `<button type="button" class="onoff${isOn(fx) ? ' on' : ''}" data-onoff="${fx.id}">${isOn(fx) ? 'Encendido' : 'Apagado'}</button>` : ''}</div>
    <div class="detail-ctl"><div class="knobs" data-ref="knobs"></div>
      ${models ? `<div class="models"><span>${fx.model === 'type' ? 'Modelo' : 'Gabinete'}</span><div class="seg" role="group">${models.map((m, i) => `<button type="button" class="chip${P()[fx.model] === i ? ' on' : ''}" data-model="${i}">${esc(m)}</button>`).join('')}</div></div>` : ''}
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
  d.querySelector('[data-ir="save"]')?.addEventListener('click', saveImportedIr);
  d.querySelector('[data-ir="restore"]')?.addEventListener('click', (e) => restoreSlot(+e.currentTarget.dataset.n));
  d.querySelector('[data-ir="slot"]')?.addEventListener('change', (e) => { S.irSlot = +e.target.value; const b = d.querySelector('[data-ir="save"]'); });
  d.querySelector('[data-ir="store"]')?.addEventListener('click', () => { const u = 'https://www.tone3000.com/search?gear=ir'; const E = window.cuberigEngine; if (E?.openStore) E.openStore(u); else window.open(u); });
  d.querySelector('[data-ir="lib"]')?.addEventListener('change', (e) => { if (e.target.value) useLibIr(e.target.value); });
  if (fx.id === 'cab' && S.libIrs == null) { S.libIrs = []; loadLibIrs(); }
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
  $('#status-sub').title = $('#status-sub').textContent;   // el texto completo, si no cabe
  $('#demo-bar').hidden = c;
  // Conectado: un icono discreto para volver a leer; sin conectar, el icono de conectar en el color principal.
  const bc = $('#btn-connect');
  bc.className = c ? 'btn btn-ghost btn-icon' : 'btn btn-primary btn-icon';
  bc.innerHTML = c ? icon('refresh') : icon('link');
  bc.title = c ? 'Volver a leer los presets de la pedalera' : 'Conectar con la Cube Baby';
  bc.setAttribute('aria-label', c ? 'Volver a leer la pedalera' : 'Conectar');
  paintDirty();
}
let toastT = 0;
function toast(msg, err = false) { const t = $('#toast'); t.textContent = msg; t.classList.toggle('err', err); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }

let presetsRead = false;   // ya se leyeron los presets de la pedalera en esta sesión
// Modo portátil: en LIVE cada pie enciende secciones de la pedalera, y con presets que traen ampli, gabinete,
// delay, reverb o modulación ese sonido llegaría al PC ya mezclado (y no se quitaría apagando los bloques de CubeRig).
// Mientras dura el modo portátil esas partes se ponen a cero EN VIVO (no se graba nada); al volver a Pedalera,
// cada preset recupera sus valores. El volumen, el tiempo y los interruptores no se tocan.
const QUIET = { type: 0, gain: 0, tone: 7, reverb: 0, fb: 0, mix: 0, mod: 8, ir: 0 };
let pedalQuiet = false;
function quietPedal(on) {
  if (!dev.state.connected || !presetsRead || !S.presets?.length) return;
  pedalQuiet = on;
  S.presets.forEach((p, i) => { for (const [k, v] of Object.entries(QUIET)) dev.setLive(i, k, on ? v : p[k]); });
}
const inLaptop = () => document.body.classList.contains('mode-laptop');
async function connectAndRead() {
  $('#btn-connect').disabled = true;
  try {
    const ok = dev.state.connected || await dev.connect();
    if (!ok) { toast(dev.state.error || 'No se encontró la pedalera', true); return; }
    const raw = await dev.readPresets();
    backupPresets(raw);
    S.saved = raw.map(decodePreset);
    S.presets = raw.map(decodePreset);
    presetsRead = true;
    renderAll();
    // La primera vez que se conecta con esta versión se cargan los presets Worship (sin guardar).
    if (!ld('cuberig.worship.pd', false)) { sv('cuberig.worship.pd', true); loadWorship(); } else
      toast('Pedalera conectada: presets leídos');
    // En modo portátil no se leen las IR de la pedalera (≈50 s de tráfico que retrasaría los footswitches); se leen al pasar a modo pedalera.
    // (Al abrir, el modo portátil puede no estar puesto todavía: se vuelve a mirar un poco después.)
    if (!inLaptop()) readCabs(); else { quietPedal(true); offerNeutral(); }
    setTimeout(() => { if (inLaptop()) quietPedal(true); offerNeutral(); }, 2000);
  } catch (err) { toast(err.message, true); }
  finally { $('#btn-connect').disabled = false; paintStatus(); }
}
// Copia de los presets cada vez que se leen de la pedalera (las 30 últimas distintas).
function backupPresets(raw) {
  const list = ld('cuberig.presetBackups', []);
  if (list[0] && JSON.stringify(list[0].presets) === JSON.stringify(raw)) return;
  list.unshift({ at: new Date().toISOString(), why: 'leídos al conectar', presets: raw }); sv('cuberig.presetBackups', list.slice(0, 30));
}
// Lee las 8 IR guardadas (unos 20 s, sin bloquear la edición) y guarda una copia la primera vez.
async function readCabs() {
  if (cabsBusy || !dev.state.connected) return;
  cabsBusy = true; S.cabIrs = [];
  const raw = [];
  try {
    for (let n = 0; n < 8; n++) {
      const bytes = await dev.readIrSlot(n, (f) => { S.cabLoading = (n + f) / 8; paintIrStat(); if (S.sel === 'cab') paintCabProgress(); });
      raw.push(bytes); S.cabRaw[n] = Uint8Array.from(bytes); S.cabIrs[n] = parseIrRecord(bytes);
      if (S.sel === 'cab' && !S.ir && P().ir === n + 1) renderDetail();
    }
    if (!localStorage.getItem('cuberig.irBackup')) {
      sv('cuberig.irBackup', { at: new Date().toISOString(), slots: raw.map((b) => btoa(String.fromCharCode(...b))) });
      toast('Copia de seguridad de las 8 IR de la pedalera guardada en este equipo');
    }
  } catch (err) { toast('No se pudieron leer las IR de la pedalera: ' + err.message, true); }
  S.cabLoading = null; cabsBusy = false; paintIrStat();
  if (S.sendAfterRead) { S.sendAfterRead = false; if (S.ir && !S.ir.onPedal && dev.state.connected) sendIr(); }
  if (S.sel === 'cab') renderDetail();
}
function paintIrStat() {
  const el = $('#pd-irstat'); if (!el) return;
  const n = S.cabIrs.filter((r) => r && !r.empty).length;
  el.innerHTML = S.cabLoading != null ? `<i class="dot"></i>Leyendo las IR… ${Math.round(S.cabLoading * 100)} %` : n ? `<i class="dot on"></i>${n} IR en la pedalera` : '';
}
function paintCabProgress() { paintIrStat(); const nt = document.querySelector('.irsave .note'); if (nt && S.cabLoading != null && /Leyendo/.test(nt.textContent)) nt.textContent = 'Leyendo las IR de la pedalera… ' + Math.round(S.cabLoading * 100) + ' %'; const ph = document.querySelector('.irph'); if (ph && S.cabLoading != null && /Leyendo/.test(ph.textContent)) ph.textContent = 'Leyendo las IR de la pedalera… ' + Math.round(S.cabLoading * 100) + ' %'; }
$('#btn-connect').addEventListener('click', connectAndRead);
async function savePresets() {
  if (!dev.state.connected) return false;
  $('#btn-save').disabled = true;
  let ok = false;
  try {
    await dev.saveAll(S.presets.map(encodePreset));
    const back = await dev.readPresets();
    const ok = back.every((b, i) => JSON.stringify(b) === JSON.stringify(encodePreset(S.presets[i])));
    S.saved = back.map(decodePreset);
    toast(ok ? 'Guardado en la pedalera' : 'Guardado, pero la pedalera devolvió valores distintos: revísalo', !ok);
  } catch (err) { toast('No se pudo guardar: ' + err.message, true); }
  paintDirty();
  return ok;
}
$('#btn-save').addEventListener('click', savePresets);
// Modo Portátil: la pedalera tiene que dejar pasar la guitarra limpia (si no, el PC recibe su ampli y su ruido).
let neutralAsked = false;
async function offerNeutral() {
  if (neutralAsked || !presetsRead || !dev.state.connected || !document.body.classList.contains('mode-laptop')) return;
  // Ya limpios y distinguibles (tipo distinto en cada uno): no se pregunta. Los limpios antiguos (mismo tipo) se renuevan.
  if (S.saved.every(isNeutral)) return;
  neutralAsked = true;
  const ok = await confirmDialog({ icon: 'save', title: 'Dejar la pedalera limpia para el portátil', text: 'Ahora la Cube Baby le pasa al portátil su propio sonido (ampli, gabinete, efectos y su ruido) y CubeRig lo procesa encima. CubeRig guarda en la pedalera 3 presets limpios, con todo apagado, para que solo suene el portátil. Usa la pedalera en LIVE (B+C): A, B y C cambian las escenas y los bancos, y lo que hace cada pie se elige en el panel de los pies. Tus presets actuales quedan respaldados y vuelves a ellos con «Presets Worship» o «Presets de fábrica».', ok: 'Guardar presets limpios', cancel: 'Ahora no' });
  if (!ok) return;
  S.presets = NEUTRAL.map(decodePreset);
  S.presets.forEach((p, i) => { for (const k of Object.keys(PARAMS)) dev.setLive(i, k, p[k]); });
  S.names = ['Portátil A', 'Portátil B', 'Portátil C']; sv('cuberig.names', S.names);
  renderAll();
  if (await savePresets()) toast('Pedalera limpia: déjala en LIVE y A, B y C cambian las escenas');
}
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
// Presets Worship: al editor y sonando en la pedalera, sin guardar hasta pulsar «Guardar en la pedalera».
function loadWorship() {
  S.presets = WORSHIP.presets.map(decodePreset);
  S.presets.forEach((p, i) => { for (const k of Object.keys(PARAMS)) dev.setLive(i, k, p[k]); });
  S.names = [...WORSHIP.names]; sv('cuberig.names', S.names);
  renderAll(); toast('Presets Worship cargados: pulsa «Guardar en la pedalera» para dejarlos');
}
$('#btn-worship').addEventListener('click', loadWorship);
$('#btn-worship').innerHTML = `${icon('star')}Presets Worship`;
$('#btn-ir').addEventListener('click', () => $('#ir-file').click());
$('#btn-ir').innerHTML = `${icon('folder')}Importar IR`;
$('#btn-factory').innerHTML = `${icon('undo')}Presets de fábrica`;
$('#btn-library').innerHTML = icon('library');
// Descargar IR de TONE3000 (siempre a mano en modo pedalera): al llegar, se abre en el panel del Cab.
$('#btn-t3k-ir').addEventListener('click', () => { const u = 'https://www.tone3000.com/search?gear=ir'; const E = window.cuberigEngine; if (E?.openStore) E.openStore(u); else window.open(u); });
$('#btn-library').addEventListener('click', () => window.dispatchEvent(new CustomEvent('cuberig:libpanel')));

let wasConnected = false;
dev.onDevice((e) => {
  if (e.type === 'state') {
    paintStatus(); if (S.sel === 'cab') renderDetail();
    if (wasConnected && !dev.state.connected) toast((dev.state.error || 'La pedalera se desconectó') + ' · reintentando sola…', true);
    wasConnected = dev.state.connected;
  }
  if (e.type === 'reconnected') toast('Pedalera reconectada');
  if (e.type === 'log') window.cuberigEngine?.log?.(e.msg);
  if (e.type === 'error') toast(e.message, true);
});

function renderAll() { renderPresets(); renderChain(); renderDetail(); paintDirty(); }
renderAll(); paintStatus();
initLaptop({ toast });

// ── Control desde el móvil: lo que ve y lo que puede tocar en modo pedalera ──
let remotePaint = false;
const pedalAdapter = {
  state: () => ({
    connected: dev.state.connected, cur: S.cur, names: S.names, presets: S.presets, dirty: dirty(),
    params: Object.fromEntries(Object.entries(PARAMS).map(([k, v]) => [k, { min: v.min, max: v.max, name: v.name || '' }])),
    effects: EFFECTS.map((e) => ({ id: e.id, name: e.name, kind: e.kind, color: e.color, desc: e.desc, params: e.params, model: e.model || null, sw: e.sw })),
    models: AMP_MODELS, cabs: CABS,
  }),
  apply(c) {
    if (c.t === 'pd.preset' && Number.isInteger(c.i) && c.i >= 0 && c.i < PRESET_COUNT) S.cur = c.i;
    else if (c.t === 'pd.set' && Object.hasOwn(PARAMS, c.k) && Number.isFinite(c.v)) {
      const i = Number.isInteger(c.i) && c.i >= 0 && c.i < PRESET_COUNT ? c.i : S.cur;
      S.presets[i][c.k] = clampParam(c.k, Math.round(c.v));
      dev.setLive(i, c.k, S.presets[i][c.k]);
      if (c.k === 'ir' && S.ir?.onPedal) S.ir.onPedal = false;
    } else if (c.t === 'pd.save') { if (!$('#btn-save').disabled) $('#btn-save').click(); return; }
    else return;
    // Repinta una vez por fotograma aunque lleguen muchas órdenes seguidas (un deslizador).
    if (!remotePaint) { remotePaint = true; requestAnimationFrame(() => { remotePaint = false; renderAll(); }); }
  },
};
initRemote({ pedalAdapter, toast });
// Vista del tablero (moderna o de pedales), común a los dos modos.
document.querySelectorAll('[data-view]').forEach((b) => { b.innerHTML = icon(b.dataset.view === 'real' ? 'stomp' : 'grid'); b.addEventListener('click', () => setView(b.dataset.view)); });
const paintViews = () => document.querySelectorAll('[data-view]').forEach((b) => { const on = b.dataset.view === (document.body.classList.contains('view-real') ? 'real' : 'modern'); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
window.addEventListener('cuberig:view', () => { paintViews(); renderChain(); });
document.body.classList.toggle('view-real', VIEW === 'real'); paintViews();
// Una IR descargada de TONE3000 llega a la biblioteca: en modo pedalera se abre lista para probar o guardar.
let libT = 0;
window.addEventListener('cuberig:lib', (e) => {
  if (e.detail?.kind !== 'ir') return;
  const key = e.detail.key; clearTimeout(libT);
  libT = setTimeout(async () => {
    await loadLibIrs();
    if (!document.body.classList.contains('mode-laptop')) { S.sel = 'cab'; paintSel(); useLibIr(key, true); }
  }, 350);
});
// Afinador abierto en modo portátil: la Cube Baby manda la guitarra a su salida por su cuenta. Se baja a 0 el volumen
// de sus presets en vivo (sin guardar) mientras se afina y se devuelve al cerrar.
window.addEventListener('cuberig:tuner', (e) => {
  if (!dev.state.connected || !S.presets?.length) return;
  S.presets.forEach((p, i) => dev.setLive(i, 'volume', e.detail ? 0 : p.volume));
});
window.addEventListener('beforeunload', () => { if (pedalQuiet) quietPedal(false); });
window.addEventListener('cuberig:mode', (e) => { if (e.detail === 'laptop') { quietPedal(true); offerNeutral(); } if (e.detail === 'pedal') {
    if (pedalQuiet) quietPedal(false); renderAll(); if (dev.state.connected && !S.cabIrs.length) readCabs(); } });
// Al pisar A, B o C la pedalera enciende o apaga sus secciones: CubeRig lo refleja.
const FS_SW = { A: 'sw3', B: 'sw2', C: 'sw1' };
dev.onDevice((e) => {
  // En PRESET: la pestaña de arriba sigue al preset que cargues con el pie (si se sabe cuál fue).
  if (e.type === 'presetfs' && e.kind === 'load' && e.preset != null && e.preset !== S.cur) { S.cur = e.preset; renderAll(); return; }
  // Siempre, en los dos modos: la pedalera enciende o apaga la sección aunque CubeRig esté en modo portátil.
  if (e.type !== 'footswitch') return;
  P()[FS_SW[e.fs]] = e.on ? 1 : 0;
  paintChain(); paintDirty(); if (EFFECTS.find((f) => f.id === S.sel)?.sw === FS_SW[e.fs]) renderDetail();
});
initPedalMonitor();
// Al abrir: intenta conectar sola (si la pedalera está enchufada).
// Al abrir se conecta; si la pedalera no está, se sigue buscando sola (y al volver se leen sus presets).
connectAndRead().finally(() => dev.autoConnect());
dev.onDevice((e) => { if (e.type === 'reconnected' && !presetsRead) connectAndRead(); });
// Desplegables con el estilo de la app (en las dos vistas y en los paneles).
initSelects();

// ── Actualizaciones: aviso discreto en la cabecera cuando hay una versión nueva ──
(function initUpdates() {
  const U = window.cuberigUpdate; if (!U) return;
  const b = $('#btn-update'), ver = $('#app-ver');
  let st = { state: 'idle' }, manual = false;
  const paintUpd = (s) => {
    st = s || st;
    if (st.state === 'downloading') { b.hidden = false; b.disabled = true; b.className = 'btn btn-update busy'; b.innerHTML = `${icon('download')}<span class="lbl">Descargando&nbsp;</span><span>${st.percent ? st.percent + ' %' : '…'}</span>`; b.title = `Descargando CubeRig ${st.version || ''}`; }
    else if (st.state === 'ready') { b.hidden = false; b.disabled = false; b.className = 'btn btn-update'; b.innerHTML = `${icon('refresh')}<span>Actualizar</span><span class="lbl">&nbsp;a ${st.version}</span>`; b.title = 'Reinicia CubeRig con la versión nueva'; }
    else b.hidden = true;
    if (manual && st.state === 'latest') { toast(`Tienes la última versión (${st.current})`); manual = false; }
    if (manual && st.state === 'error') { toast(st.message || 'No se pudo comprobar', true); manual = false; }
  };
  U.on(paintUpd); U.state().then(paintUpd);
  U.version().then((v) => { ver.textContent = 'v' + v; ver.dataset.tip = `CubeRig ${v} · pulsa para buscar actualizaciones`; });
  ver.addEventListener('click', () => { manual = true; U.check().then((r) => { if (r?.status === 'dev') { toast('En desarrollo no se buscan actualizaciones'); manual = false; } }); });
  b.addEventListener('click', async () => {
    if (st.state !== 'ready') return;
    const ok = await confirmDialog({ icon: 'refresh', title: `Actualizar a CubeRig ${st.version}`, text: (st.notes ? st.notes + String.fromCharCode(10, 10) : '') + 'CubeRig se cierra, se instala la versión nueva y vuelve a abrirse solo. Tus escenas y tu biblioteca se conservan.', ok: 'Actualizar ahora', cancel: 'Más tarde' });
    if (ok) U.install();
  });
})();
