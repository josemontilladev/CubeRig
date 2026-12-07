// ─────────────────────────────────────────────────────────────────────────
// Conexión con la Cube Baby por USB-MIDI (Web MIDI con SysEx).
//   connect()        → busca la pedalera (se identifica con 0x11) y lee sus presets
//   readPresets()    → 3 × 16 bytes (memoria tipo 5, dirección 0)
//   setLive(p, k, v) → cambio en vivo de un parámetro (sin guardar; bit 31)
//   saveAll(bytes48) → guarda los 3 presets en la pedalera
// Cada escritura espera el ACK (0x00, estado 0). Sin pedal: modo demo.
// ─────────────────────────────────────────────────────────────────────────

import { identify, readMem, writeMem, eraseMem, memCheck, parse, readReply, status } from './proto.js';
import { PRESET_SIZE, PRESET_COUNT, liveAddr } from './model.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listeners = new Set();
const emit = (e) => { for (const f of listeners) { try { f(e); } catch (_) {} } };
export const onDevice = (f) => { listeners.add(f); return () => listeners.delete(f); };

let access = null, out = null, inp = null;
// Una sola conversación a la vez con la pedalera (lecturas, cambios en vivo, IR).
let chain = Promise.resolve();
function exclusive(fn) { const r = chain.then(fn, fn); chain = r.catch(() => {}); return r; }
let waiter = null;             // { cmd, resolve, timer }
export const state = { connected: false, name: '', port: '', demo: true, error: '' };

function onMessage(e) {
  const m = parse(e.data);
  // Cualquier cosa que no sea SysEx de la pedalera (notas, CC, cambio de programa…) también se avisa.
  if (!m) { emit({ type: 'midi', data: Array.from(e.data || []) }); return; }
  const want = waiter && (waiter.cmd === m.cmd || (m.cmd === 0x00 && (waiter.cmd === 'ack' || waiter.cmd === 'ack24')) || (m.cmd === 0x24 && waiter.cmd === 'ack24'));
  if (want) {
    const w = waiter; waiter = null; clearTimeout(w.timer); w.resolve(m);
  } else {
    // Mensaje que la pedalera manda por su cuenta (p. ej. al girar una perilla): se avisa.
    emit({ type: 'unsolicited', cmd: m.cmd, payload: m.payload });
  }
}
function request(msg, expect, ms = 2000) {
  return new Promise((resolve, reject) => {
    if (!out) { reject(new Error('Sin pedal conectado')); return; }
    if (waiter) { clearTimeout(waiter.timer); waiter.resolve(null); }
    waiter = { cmd: expect, resolve, timer: setTimeout(() => { waiter = null; reject(new Error('La pedalera no respondió')); }, ms) };
    try { out.send(msg); } catch (err) { clearTimeout(waiter.timer); waiter = null; reject(err); }
  });
}

/** Busca la pedalera entre los puertos MIDI. Devuelve true si la encontró. */
export async function connect() {
  state.error = '';
  try {
    if (!access) {
      access = await navigator.requestMIDIAccess({ sysex: true });
      access.onstatechange = () => { if (state.connected && (!out || out.state !== 'connected')) { disconnect('La pedalera se desconectó'); } };
      for (let t = 0; t < 6 && access.outputs.size === 0; t++) await sleep(400);
    }
  } catch (err) { state.error = 'Este equipo no deja usar MIDI con SysEx'; emit({ type: 'state' }); return false; }
  const outs = [...access.outputs.values()].filter((o) => !/gs wavetable|microsoft/i.test(o.name));
  const ins = [...access.inputs.values()];
  // Primero los que se llaman como la pedalera; luego el resto.
  outs.sort((a, b) => (/usb-?midi|cube|cuvave|m-?vave/i.test(b.name) ? 1 : 0) - (/usb-?midi|cube|cuvave|m-?vave/i.test(a.name) ? 1 : 0));
  for (const o of outs) {
    const pairIn = ins.find((i) => i.name === o.name) || ins.find((i) => i.name.slice(0, 6) === o.name.slice(0, 6)) || ins[0];
    if (!pairIn) continue;
    try { await o.open(); await pairIn.open(); } catch (_) { continue; }
    out = o; inp = pairIn; inp.onmidimessage = onMessage;
    try {
      const r = await request(identify(), 0x11, 1200);
      if (r && r.cmd === 0x11) {
        state.name = String.fromCharCode(...r.payload.slice(0, 16).filter((c) => c >= 32 && c < 127)).trim() || 'Cube Baby';
        state.port = o.name; state.connected = true; state.demo = false;
        try { await request(status(), 0x12, 800); } catch (_) {}
        emit({ type: 'state' });
        return true;
      }
    } catch (_) { /* este puerto no es la pedalera */ }
    try { inp.onmidimessage = null; } catch (_) {}
    out = null; inp = null;
  }
  state.error = outs.length ? 'No se encontró la Cube Baby (¿CubeSuite abierto? ciérralo)' : 'No hay puertos MIDI: conecta la pedalera por USB y enciéndela';
  emit({ type: 'state' });
  return false;
}

export function disconnect(reason = '') {
  try { if (inp) inp.onmidimessage = null; } catch (_) {}
  out = null; inp = null;
  state.connected = false; state.demo = true; state.error = reason;
  emit({ type: 'state' });
}

/** Lee los 3 presets (48 bytes). */
async function read(type, addr, len, ms = 2500) {
  const r = await request(readMem(type, addr, len), 0x23, ms);
  if (!r || !r.ok) throw new Error('Lectura dañada');
  const rep = readReply(r.payload);
  if (rep.data.length !== len) throw new Error('Lectura incompleta');
  return rep.data;
}
const split = (data) => [0, 1, 2].map((i) => data.slice(i * PRESET_SIZE, i * PRESET_SIZE + PRESET_SIZE));

/** Lee los 3 presets guardados (48 bytes). */
export function readPresets() { return exclusive(async () => split(await read(5, 0, PRESET_SIZE * PRESET_COUNT))); }

/** Lee lo que está sonando ahora (la copia en vivo de los 3 presets, con los cambios hechos en la pedalera). */
export function readLive() { return exclusive(async () => split(await read(5, 0x80000000, PRESET_SIZE * PRESET_COUNT, 1500))); }

/** Lectura larga en trozos pequeños (con 113 bytes la pedalera llegó a desconectarse). Solo lectura. */
// Cada trozo va por separado en la cola, así los cambios en vivo no esperan a que acabe.
export async function readBlock(type, addr, len, chunk = 32, onProgress) {
  const out = [];
  for (let o = 0; o < len; o += chunk) {
    out.push(...await exclusive(() => read(type, addr + o, Math.min(chunk, len - o))));
    onProgress?.(Math.min(1, (o + chunk) / len));
    await sleep(10);
  }
  return out;
}

/** Las 8 IR guardadas (banco 0, 0x69000 + n·0x1000; 0x808 bytes cada una). Solo lectura. */
export const IR_SLOT_BASE = 0x69000, IR_SLOT_STRIDE = 0x1000, IR_RECORD = 0x808;
export function readIrSlot(n, onProgress) { return readBlock(0, IR_SLOT_BASE + n * IR_SLOT_STRIDE, IR_RECORD, 32, onProgress); }

async function write(type, addr, data, ms = 3000) {
  const r = await request(writeMem(type, addr, data), 'ack', ms);
  const st = r && r.payload ? r.payload[0] : 0;
  if (st !== 0) throw new Error('La pedalera rechazó el cambio (' + st + ')');
}
// La orden 0x24 que CubeSuite manda tras la IR. La respuesta no se usa: si no llega, se sigue.
async function check(type, addr, value) { try { await request(memCheck(type, addr, value), 'ack24', 1200); } catch (_) {} }

/**
 * Prueba una IR en la pedalera sin guardarla (memoria tipo 4, como «Preview» de CubeSuite):
 * bandera 0 → datos (distancia + 512 muestras) en trozos de 128 bytes → bandera 1.
 * Al cambiar el gabinete o apagar la pedalera vuelve la IR que tuviera guardada.
 */
export function previewIr(payload, onProgress) {
  return exclusive(async () => {
    if (!state.connected) throw new Error('Sin pedal conectado');
    await write(4, 0x764, [0]); await sleep(60);
    await check(4, 0x764, 1); await sleep(60);
    for (let o = 0; o < payload.length; o += 128) {
      await write(4, 0x768 + o, Array.from(payload.subarray(o, o + 128)));
      onProgress?.(Math.min(1, (o + 128) / payload.length));
      await sleep(25);
    }
    await check(4, 0x768, payload.length); await sleep(60);
    await write(4, 0x764, [1]); await sleep(60);
    await check(4, 0x764, 1); await sleep(30);
    // Comprobación: lo que quedó en la memoria de la pedalera es lo que mandamos.
    const head = await read(4, 0x768, 16, 1500);
    if (head.some((b, i) => b !== payload[i])) throw new Error('La IR no llegó completa (comprobación fallida)');
  });
}

/**
 * Guarda una IR para siempre en uno de los 8 huecos (como «Guardar» de CubeSuite):
 * borrar el sector (0x21) → escribir el registro de 0x808 bytes en trozos de 128 → releer y comparar.
 * Solo toca 0x69000–0x70FFF: el firmware vive en la misma memoria y escribir fuera podría inutilizar la pedalera.
 * Devuelve lo que había antes en el hueco (para poder volver atrás).
 */
export async function saveIrSlot(n, record, onProgress) {
  if (!Number.isInteger(n) || n < 0 || n > 7) throw new Error('Hueco de IR no válido');
  if (!(record instanceof Uint8Array) || record.length !== IR_RECORD) throw new Error('Registro de IR no válido');
  const addr = IR_SLOT_BASE + n * IR_SLOT_STRIDE;
  if (addr < 0x69000 || addr + IR_SLOT_STRIDE > 0x71000) throw new Error('Dirección fuera de la zona de IR');
  if (!state.connected) throw new Error('Sin pedal conectado');
  const before = await readBlock(0, addr, IR_RECORD, 32, (f) => onProgress?.(f * 0.3, 'copia'));
  await exclusive(async () => {
    if (!state.connected) throw new Error('Sin pedal conectado');
    onProgress?.(0.3, 'borrando');
    const r = await request(eraseMem(0, addr), 'ack', 30000);
    const st = r && r.payload ? r.payload[0] : 0;
    if (st !== 0) throw new Error('La pedalera no dejó borrar el hueco (' + st + ')');
    await sleep(80);
    for (let o = 0; o < record.length; o += 128) {
      await write(0, addr + o, Array.from(record.subarray(o, o + 128)), 3000);
      onProgress?.(0.32 + 0.4 * Math.min(1, (o + 128) / record.length), 'escribiendo');
      await sleep(40);
    }
  });
  await sleep(80);
  const after = await readBlock(0, addr, IR_RECORD, 32, (f) => onProgress?.(0.72 + f * 0.28, 'comprobando'));
  const bad = after.findIndex((b, i) => b !== record[i]);
  if (bad >= 0) throw new Error('La IR guardada no coincide al releerla (byte ' + bad + ')');
  return Uint8Array.from(before);
}

// Cambios en vivo: como mucho uno cada 45 ms por parámetro; siempre llega el último.
const pending = new Map();
let pumping = false;
export function setLive(preset, key, value) {
  if (!state.connected) return;
  pending.set(preset + ':' + key, { preset, key, value });
  if (!pumping) pump();
}
async function pump() {
  pumping = true;
  while (pending.size && state.connected) {
    const [k, v] = pending.entries().next().value;
    pending.delete(k);
    try { await exclusive(() => write(5, liveAddr(v.preset, v.key), [v.value], 1500)); } catch (err) { emit({ type: 'error', message: err.message }); }
    await sleep(45);
  }
  pumping = false;
}

/** Guarda los 3 presets en la memoria de la pedalera. */
export async function saveAll(presets) {
  const data = presets.flatMap((p) => p.slice(0, PRESET_SIZE));
  await exclusive(() => write(5, 0, data, 10000));
}

/** «USB Loopback» (banco 0, 0x3000): 1 = lo que suena en el PC vuelve a entrar por la grabación. */
export async function getLoopback() { return (await exclusive(() => read(0, 0x3000, 1, 1200)))[0]; }
export function setLoopback(on) { return exclusive(() => write(0, 0x3000, [on ? 1 : 0], 1500)); }

/** Estado de la pedalera (0x12): 6 bytes. Se usa para ver si cambia al pisar un footswitch. */
export async function readStatus() {
  const r = await exclusive(() => request(status(), 0x12, 800));
  return r ? r.payload : null;
}

// ── Footswitches ─────────────────────────────────────────────────────────
// La pedalera no avisa cuando la pisas, pero cada footswitch enciende o apaga su sección
// y eso se ve en su memoria de trabajo (tipo 4): A (IR CAB · REVERB) en 0x6E0,
// B (DELAY · MOD) en 0x63C y C (TONE · AMP) en 0x10 (0 apagado, 2 encendido).
// Se leen esos 3 bytes en bucle (unas 3 vueltas por segundo; más rápido colgó la pedalera).
const FS_ADDR = { A: 0x6e0, B: 0x63c, C: 0x10 };
export const fsWatch = { running: false, polls: 0, fails: 0, last: null, pause: 30 };
/** pause: descanso entre vueltas (30 ms en modo portátil; más en modo pedalera, donde solo hace falta ver A+C y las secciones). */
export function watchFootswitches(on, pause = FS_PAUSE) {
  fsWatch.pause = pause;
  if (on && !fsWatch.running) { fsWatch.running = true; fsWatch.last = null; fsLoop(++fsGen); }
  else if (!on) fsWatch.running = false;
}
// Cada lectura tarda ~22 ms. Se avisa en cuanto un byte cambia (sin esperar a leer los tres)
// y se descansa poco entre vueltas: una pisada se detecta en ~50 ms de media.
export const FS_PAUSE = 30;
let fsGen = 0;
async function fsLoop(gen) {
  const last = {};
  while (fsWatch.running && gen === fsGen) {
    if (state.connected) {
      try {
        for (const [k, a] of Object.entries(FS_ADDR)) {
          if (!fsWatch.running || gen !== fsGen) break;
          const v = (await exclusive(() => read(4, a, 1, 900)))[0];
          if (k in last && v !== last[k]) emit({ type: 'footswitch', fs: k, on: v !== 0 });
          last[k] = v;
        }
        fsWatch.polls++; fsWatch.last = { ...last };
      } catch (_) { fsWatch.fails++; for (const k in last) delete last[k]; fsWatch.last = null; await sleep(700); }
    } else { for (const k in last) delete last[k]; fsWatch.last = null; }
    await sleep(state.connected ? fsWatch.pause : 300);
  }
}
