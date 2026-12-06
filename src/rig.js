// ─────────────────────────────────────────────────────────────────────────
// Modo portátil: la Cube Baby hace de tarjeta de sonido y el sonido se hace aquí.
//   guitarra → Cube Baby (USB, 48 kHz) → entrada → puerta de ruido →
//   NAM de pedal (opcional) → NAM de amplificador → IR de gabinete (completa) →
//   ecualizador → volumen → protección de picos → salida (Cube Baby o auriculares)
// El motor NAM es el oficial (neural-amp-modeler-wasm, MIT) en un AudioWorklet.
// ─────────────────────────────────────────────────────────────────────────

import { NamEngine } from './vendor/nam/index.js';
import { parseWav, resample, IR_RATE } from './ir.js';

const db = (v) => Math.pow(10, v / 20);
const listeners = new Set();
const emit = (e) => { for (const f of listeners) { try { f(e); } catch (_) {} } };
export const onRig = (f) => { listeners.add(f); return () => listeners.delete(f); };

export const rig = {
  running: false,
  ctx: null, stream: null, engine: null,
  nodes: null,
  slots: { pedal: null, amp: null },   // { name, info } del .nam cargado
  cab: null,                           // { name, ms }
  latencyMs: 0,
  error: '',
};

// Ajustes (lo que se guarda en el preset del portátil).
export const settings = {
  input: 0,            // dB de ganancia de entrada (antes de los NAM)
  gate: -62,           // dBFS
  gateOn: true,
  eq: { bass: 0, mid: 0, treble: 0, presence: 0 },   // dB, ±12
  volume: -6,          // dB de salida
  cabOn: true,
  pedalOn: true,
};

/** Dispositivos de audio (pide permiso una vez para ver los nombres). */
export async function listDevices() {
  let devs = await navigator.mediaDevices.enumerateDevices();
  if (!devs.some((d) => d.kind === 'audioinput' && d.label)) {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); } catch (_) {}
    devs = await navigator.mediaDevices.enumerateDevices();
  }
  const isCube = (d) => /usb-audio|cube|sinco|301a/i.test(d.label);
  const ins = devs.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
  const outs = devs.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
  return { ins, outs, cubeIn: ins.find(isCube)?.deviceId || '', cubeOut: outs.find(isCube)?.deviceId || '' };
}

/** Arranca el audio. */
export async function start({ inputId, outputId }) {
  if (rig.running) await stop();
  rig.error = '';
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
  try {
    if (outputId && ctx.setSinkId) await ctx.setSinkId(outputId);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: inputId ? { exact: inputId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, latency: 0 },
    });
    await ctx.audioWorklet.addModule(new URL('./rig-worklet.js', import.meta.url));
    const engine = await NamEngine.attach(ctx);
    const n = {};
    n.src = ctx.createMediaStreamSource(stream);
    n.split = ctx.createChannelSplitter(2);           // solo el canal 1 (mono)
    n.inGain = ctx.createGain();
    n.gate = new AudioWorkletNode(ctx, 'cr-gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    n.pedal = await engine.createNode(); n.pedalTrim = ctx.createGain();
    n.amp = await engine.createNode(); n.ampTrim = ctx.createGain();
    n.cab = ctx.createConvolver(); n.cab.normalize = false;
    n.cabBypass = ctx.createGain(); n.cabWet = ctx.createGain();
    n.cabSum = ctx.createGain();
    const bq = (type, f, q) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q) b.Q.value = q; return b; };
    n.lowCut = bq('highpass', 70, 0.7);   // quita retumbe por debajo de lo que da un gabinete real
    n.highCut = bq('lowpass', 9500, 0.7); // y el «zumbido digital» por encima
    n.bass = bq('lowshelf', 120); n.mid = bq('peaking', 750, 0.8); n.treble = bq('highshelf', 3200); n.presence = bq('peaking', 5200, 1.1);
    n.out = ctx.createGain();
    n.limit = ctx.createDynamicsCompressor();     // protección: no deja pasar picos fuertes
    n.limit.threshold.value = -3; n.limit.knee.value = 0; n.limit.ratio.value = 20; n.limit.attack.value = 0.001; n.limit.release.value = 0.1;
    n.meterOut = ctx.createAnalyser(); n.meterOut.fftSize = 1024;

    n.src.connect(n.split); n.split.connect(n.inGain, 0);
    n.inGain.connect(n.gate);
    n.gate.connect(n.pedal); n.pedal.connect(n.pedalTrim); n.pedalTrim.connect(n.amp);
    n.amp.connect(n.ampTrim);
    n.ampTrim.connect(n.cab); n.cab.connect(n.cabWet); n.cabWet.connect(n.cabSum);
    n.ampTrim.connect(n.cabBypass); n.cabBypass.connect(n.cabSum);
    n.cabSum.connect(n.lowCut); n.lowCut.connect(n.highCut);
    n.highCut.connect(n.bass); n.bass.connect(n.mid); n.mid.connect(n.treble); n.treble.connect(n.presence);
    n.presence.connect(n.out); n.out.connect(n.limit); n.limit.connect(ctx.destination); n.limit.connect(n.meterOut);
    n.gate.port.onmessage = (e) => emit({ type: 'meter', input: e.data.peak, gateOpen: e.data.open, output: outPeak() });

    Object.assign(rig, { ctx, stream, engine, nodes: n, running: true });
    rig.latencyMs = Math.round(((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000);
    applySettings();
    // Recupera lo cargado antes (si se paró y se volvió a arrancar).
    for (const k of ['pedal', 'amp']) if (rig.slots[k]?.json) await loadNam(k, rig.slots[k].json, rig.slots[k].name);
    if (rig.cab?.buffer) setCabBuffer(rig.cab.buffer, rig.cab.name);
    emit({ type: 'state' });
    return true;
  } catch (err) {
    try { ctx.close(); } catch (_) {}
    rig.error = /Permission|NotAllowed/i.test(err.name + err.message) ? 'Sin permiso para usar la entrada de audio' : /NotFound|Overconstrained/i.test(err.name) ? 'No se encontró esa entrada de audio' : err.message;
    emit({ type: 'state' });
    return false;
  }
}

export async function stop() {
  if (!rig.running) return;
  rig.stream?.getTracks().forEach((t) => t.stop());
  try { await rig.ctx.close(); } catch (_) {}
  Object.assign(rig, { running: false, ctx: null, stream: null, engine: null, nodes: null, latencyMs: 0 });
  emit({ type: 'state' });
}

function outPeak() {
  const a = rig.nodes?.meterOut; if (!a) return -120;
  const buf = new Float32Array(a.fftSize); a.getFloatTimeDomainData(buf);
  let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v));
  return p > 0 ? 20 * Math.log10(p) : -120;
}

/** Aplica `settings` al gráfico de audio (rápido y sin clics). */
export function applySettings() {
  const n = rig.nodes; if (!n) return;
  const t = rig.ctx.currentTime, set = (p, v) => p.setTargetAtTime(v, t, 0.015);
  set(n.inGain.gain, db(settings.input));
  n.gate.parameters.get('threshold').setValueAtTime(settings.gate, t);
  n.gate.parameters.get('enabled').setValueAtTime(settings.gateOn ? 1 : 0, t);
  set(n.bass.gain, settings.eq.bass); set(n.mid.gain, settings.eq.mid);
  set(n.treble.gain, settings.eq.treble); set(n.presence.gain, settings.eq.presence);
  set(n.out.gain, db(settings.volume));
  const cab = settings.cabOn && !!rig.cab;
  set(n.cabWet.gain, cab ? 1 : 0); set(n.cabBypass.gain, cab ? 0 : 1);
  set(n.lowCut.frequency, cab ? 70 : 20); set(n.highCut.frequency, cab ? 9500 : 20000);
  set(n.pedalTrim.gain, db(rig.slots.pedal?.trim ?? 0));
  set(n.ampTrim.gain, db(rig.slots.amp?.trim ?? 0));
}

/**
 * Carga un modelo .nam (texto JSON) en «pedal» o «amp». Iguala el volumen con el
 * dato de sonoridad del modelo (−18 dB de referencia, como hace NAM).
 */
export async function loadNam(slot, json, name) {
  let meta = {};
  try { const j = JSON.parse(json); meta = j.metadata || j.config?.submodels?.[0]?.model?.metadata || {}; } catch (_) { throw new Error('El archivo no es un modelo .nam válido'); }
  const entry = { name, json, meta, info: null, trim: 0 };
  if (rig.running) {
    const node = rig.nodes[slot];
    const info = await node.loadModel(json);
    entry.info = info;
    const loud = info.hasLoudness ? info.loudness : (typeof meta.loudness === 'number' ? meta.loudness : null);
    entry.trim = loud == null ? 0 : Math.max(-24, Math.min(24, -18 - loud));
    if (info.expectedSampleRate > 0 && info.expectedSampleRate !== 48000) entry.warn = `Modelo hecho a ${info.expectedSampleRate / 1000} kHz`;
  }
  rig.slots[slot] = entry;
  applySettings();
  emit({ type: 'state' });
  return entry;
}
export async function clearNam(slot) {
  if (rig.running && rig.slots[slot]) await rig.nodes[slot].unloadModel();
  rig.slots[slot] = null; applySettings(); emit({ type: 'state' });
}

/** IR de gabinete a resolución completa (sin el límite de 512 muestras de la pedalera). */
export function loadCabWav(bytes, name) {
  const w = parseWav(bytes);
  let s = resample(w.samples, w.rate, IR_RATE);
  if (s.length > IR_RATE) s = s.subarray(0, IR_RATE);           // como mucho 1 s
  // Volumen parejo entre IR distintas: energía a la de un impulso de pico 1 recortado.
  let e = 0; for (const v of s) e += v * v;
  const k = e > 0 ? 0.35 / Math.sqrt(e) : 1;
  const buffer = { rate: IR_RATE, data: Float32Array.from(s, (v) => v * k) };
  setCabBuffer(buffer, name);
  return { ms: Math.round(s.length / IR_RATE * 1000) };
}
function setCabBuffer(buffer, name) {
  rig.cab = { name, buffer, ms: Math.round(buffer.data.length / buffer.rate * 1000) };
  if (rig.running) {
    const ab = rig.ctx.createBuffer(1, buffer.data.length, buffer.rate);
    ab.copyToChannel(buffer.data, 0);
    rig.nodes.cab.buffer = ab;
  }
  applySettings(); emit({ type: 'state' });
}
export function clearCab() { rig.cab = null; if (rig.running) rig.nodes.cab.buffer = null; applySettings(); emit({ type: 'state' }); }
