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
// Cola de órdenes a la pedalera: de una en una. Los footswitches y los cambios en vivo van por
// delante de lo largo (leer o guardar IR), para que escenas y perillas respondan al momento.
const Q = { hi: [], lo: [], busy: false };
function exclusive(fn, hi = false) {
  return new Promise((resolve, reject) => { (hi ? Q.hi : Q.lo).push({ fn, resolve, reject }); runQueue(); });
}
async function runQueue() {
  if (Q.busy) return;
  Q.busy = true;
  while (Q.hi.length || Q.lo.length) {
    const j = (Q.hi.length ? Q.hi : Q.lo).shift();
    try { j.resolve(await j.fn()); } catch (err) { j.reject(err); }
  }
  Q.busy = false;
}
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
      access.onstatechange = (e) => {
        if (state.connected && (!out || out.state !== 'connected')) { disconnect('La pedalera se desconectó del USB'); return; }
        // Un puerto volvió: si se estaba esperando a la pedalera, se prueba ya.
        if (!state.connected && wanted && e?.port?.state === 'connected') kick?.();
      };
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
        fsWatch.modeKnown = false; fsWatch.presetMode = false;
        state.port = o.name; state.connected = true; state.demo = false; wanted = true;
        log('conectada: ' + state.name + ' por ' + o.name);
        try { await request(status(), 0x12, 800); } catch (_) {}
        emit({ type: 'state' });
        return true;
      }
    } catch (_) { /* este puerto no es la pedalera */ }
    try { inp.onmidimessage = null; } catch (_) {}
    out = null; inp = null;
  }
  state.error = outs.length ? 'No se encontró la Cube Baby (¿CubeSuite abierto? ciérralo)' : 'Windows no ve la pedalera: revisa que esté encendida y el cable USB';
  emit({ type: 'state' });
  return false;
}

export function disconnect(reason = '') {
  try { if (inp) inp.onmidimessage = null; } catch (_) {}
  out = null; inp = null;
  const was = state.connected;
  state.connected = false; state.demo = true; state.error = reason;
  if (was) log('desconectada: ' + (reason || 'sin motivo'));
  emit({ type: 'state' });
  if (was && wanted) reconnectLoop(reason);
}

/** Mantenerse conectado: si ahora no está (o se cae), se busca sola cada 2 s. */
export function autoConnect() { wanted = true; if (!state.connected) reconnectLoop(''); }

// Registro de lo que pasa con la pedalera (la app lo guarda en logs/pedal.log).
export function log(msg) { emit({ type: 'log', msg }); }

// Reconexión sola: si la pedalera se cae (cable, cuelgue, reinicio), se vuelve a buscar cada 2 s,
// y al momento si Windows avisa de que su puerto volvió. Se para en cuanto responde.
let wanted = false, reconnecting = false, kick = null;
async function reconnectLoop(reason) {
  if (reconnecting) return;
  reconnecting = true; let tries = 0;
  while (wanted && !state.connected) {
    await new Promise((r) => { kick = r; setTimeout(r, tries ? 2000 : 800); });
    kick = null; tries++;
    if (state.connected) break;
    let ok = false; try { ok = await connect(); } catch (_) {}
    if (ok) { log('reconectada tras ' + tries + ' intento(s)'); emit({ type: 'reconnected', tries }); break; }
    // Se mantiene el motivo real a la vista (más útil que «no se encontró»).
    if (reason && tries < 4) { state.error = reason; emit({ type: 'state' }); }
  }
  reconnecting = false;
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
export function readPresets() { return exclusive(async () => { const r = split(await read(5, 0, PRESET_SIZE * PRESET_COUNT)); r.forEach((p, i) => { hints[i] = Array.from(p); }); return r; }); }
// Copia de lo que tiene cada preset (tipo, ganancia, secciones): sirve para saber qué preset cargó una pisada en modo PRESET.
const hints = [[], [], []];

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
  if (hints[preset]) hints[preset][liveAddr(preset, key) - 0x80000000 - preset * PRESET_SIZE] = value;
  if (!pumping) pump();
}
async function pump() {
  pumping = true;
  while (pending.size && state.connected) {
    const [k, v] = pending.entries().next().value;
    pending.delete(k);
    try { await exclusive(() => write(5, liveAddr(v.preset, v.key), [v.value], 1500), true); } catch (err) { emit({ type: 'error', message: err.message }); }
    await sleep(45);
  }
  pumping = false;
}

/** Guarda los 3 presets en la memoria de la pedalera. */
export async function saveAll(presets) {
  const data = presets.flatMap((p) => p.slice(0, PRESET_SIZE));
  presets.forEach((p, i) => { hints[i] = Array.from(p.slice(0, PRESET_SIZE)); });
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
// Se leen en bucle con una pausa entre vueltas (sin pausas la pedalera se colgó). A y B caen en
// la misma zona: una sola lectura de 165 bytes (tarda lo mismo que 1 byte, ~20 ms) trae los dos.
const FS_ADDR = { A: 0x6e0, B: 0x63c, C: 0x10 };
// La lectura de C trae también 0x11 (GAIN) y 0x1C–0x2F (tablas del tipo de ampli): en modo PRESET cada
// pisada carga un preset entero y eso cambia esas tablas o la ganancia; en modo LIVE una pisada no las toca.
const FS_READS = [{ addr: 0x63c, len: 0xa5, keys: { B: 0, A: 0xa4 } }, { addr: 0x10, len: 0x20, keys: { C: 0 }, preset: { gain: 1, from: 0xc, to: 0x20 } }];
const FS_READS_SAFE = Object.entries(FS_ADDR).map(([k, a]) => ({ addr: a, len: 1, keys: { [k]: 0 } }));
let fsBigFails = 0;   // si la lectura doble falla varias veces seguidas, se vuelve a leer byte a byte
export const fsWatch = { running: false, polls: 0, fails: 0, last: null, pause: 30, cycleMs: 0, readMs: 0, presetMode: false, modeKnown: false };
/** pause: descanso entre vueltas (30 ms en modo portátil; más en modo pedalera, donde solo hace falta ver A+C y las secciones). */
export function watchFootswitches(on, pause = FS_PAUSE) {
  fsWatch.pause = pause;
  if (on && !fsWatch.running) { fsWatch.running = true; fsWatch.last = null; fsLoop(++fsGen); }
  else if (!on) fsWatch.running = false;
}
// La pedalera atiende una petición cada ~48 ms (medido: da igual la pausa que se deje). Una vuelta
// son 2 lecturas (~96 ms): una pisada se nota en ~50–100 ms. Se avisa en cuanto cambia un byte.
// La pausa corta entre vueltas no cuesta tiempo y evita que la pedalera se cuelgue.
export const FS_PAUSE = 20;
let fsGen = 0;
// Modo PRESET (B+C en la pedalera): cada pisada carga un preset y no se puede saber qué footswitch fue.
// Esas vueltas no cambian de escena; se avisa una vez para que se pase a LIVE.
// Hasta la primera pisada no se sabe en qué modo está (modeKnown), y al reconectar se vuelve a no saber.
function setPresetMode(on) {
  const was = fsWatch.modeKnown; fsWatch.modeKnown = true;
  if (fsWatch.presetMode === on && was) return;
  fsWatch.presetMode = on; emit({ type: 'presetmode', on });
}
// ¿Qué preset acaba de cargar la pedalera? Se compara lo que hay en su RAM (ganancia, tablas del tipo de
// ampli y las 3 secciones) con los 3 presets. Las tablas no se pueden traducir a un tipo, pero se aprenden:
// cuando un preset se reconoce sin duda, se apunta su huella. Si dos presets empatan, no se sabe (null).
const tblSeen = [null, null, null];
function whichPreset(gain, secs, tbl) {
  const sc = hints.map((h, i) => {
    if (!h.length) return -99;
    let n = h[1] === gain ? 2 : 0;
    // A = AMB (byte 10), B = FX (11), C = DRIVE (12)
    [10, 11, 12].forEach((o, j) => { n += (h[o] ? 1 : 0) === (secs[j] ? 1 : 0) ? 1 : -3; });
    if (tblSeen[i]) n += tblSeen[i] === tbl ? 3 : -4;
    return n;
  });
  const best = Math.max(...sc); if (best < 2) return null;
  const who = sc.flatMap((v, i) => (v === best ? [i] : []));
  if (who.length !== 1) return null;
  if (best >= 5) tblSeen[who[0]] = tbl;
  return who[0];
}
// Latencia: en modo LIVE cada pisada se avisa en cuanto se lee (sin esperar al resto de la vuelta).
// Si luego, en esa misma vuelta o la siguiente, se ve que era un preset cargándose, se avisa
// «footswitch-revert» para deshacer el cambio, y desde ahí (modo PRESET) se espera a la vuelta entera.
// Estabilidad: varias lecturas fallidas seguidas → se pregunta a la pedalera si sigue ahí; si no
// contesta, se da por desconectada y se reintenta sola (ver reconnectLoop).
async function fsLoop(gen) {
  const last = {}; let sig = null, cycle = 0, loadAt = -9, failRow = 0, calmUntil = 0, lastFast = -9;
  // Modo PRESET: una pisada se da por terminada cuando una vuelta ya no trae cambios (pend).
  let pend = false, prevZero = false, loaded = null, bcAt = -9, hold = null, chgAt = -9; const chAt = { A: -9, B: -9, C: -9 };
  while (fsWatch.running && gen === fsGen) {
    if (state.connected) {
      try {
        const c0 = performance.now();
        const changed = []; let presetLoad = false;
        cycle++;
        for (const r of fsBigFails >= 3 ? FS_READS_SAFE : FS_READS) {
          if (!fsWatch.running || gen !== fsGen) break;
          let d;
          try { d = await exclusive(() => read(4, r.addr, r.len, 900), true); if (r.len > 1) fsBigFails = 0; }
          catch (err) { if (r.len > 1) fsBigFails++; throw err; }
          for (const [k, off] of Object.entries(r.keys)) {
            const v = d[off];
            if (k in last && v !== last[k]) {
              const e = { type: 'footswitch', fs: k, on: v !== 0 };
              // Camino rápido (LIVE): se avisa ya.
              if (!fsWatch.presetMode && cycle - loadAt > 1) { emit(e); e.sent = true; lastFast = cycle; }
              changed.push(e);
            }
            last[k] = v;
          }
          if (r.preset) {
            const now = [d[r.preset.gain], ...d.slice(r.preset.from, r.preset.to)];
            if (sig) { let n = 0; now.forEach((v, i) => { if (v !== sig[i]) n++; }); if (now[0] !== sig[0] || n >= 4) presetLoad = true; }
            sig = now; last.gain = now[0]; last.tbl = now.slice(1).join(',');
          }
        }
        failRow = 0;
        // Las tres secciones apagadas a la vez = bypass del preset (repisar el mismo footswitch en modo PRESET).
        const allOff = changed.length >= 2 && ['A', 'B', 'C'].every((k) => last[k] === 0);
        const secs = ['A', 'B', 'C'].map((k) => last[k] || 0), zero = secs.every((v) => !v);
        if (changed.length || presetLoad) log(`pies: ${changed.map((e) => e.fs + (e.on ? '+' : '-')).join(' ') || '—'}${presetLoad ? ' · carga preset' : ''} · secciones ${secs.join('')} · ${fsWatch.presetMode ? 'PRESET' : 'LIVE'}`);
        for (const e of changed) chAt[e.fs] = cycle;
        if (presetLoad) loadAt = cycle;
        // En PRESET, una sola sección que cambia puede ser la mitad de una pisada (cayó entre las dos lecturas):
        // se espera una vuelta. Si no llega nada más, era una pisada en LIVE (la pedalera cambió de modo).
        if (hold) {
          const h = hold; hold = null;
          if (!changed.length && !presetLoad && fsWatch.presetMode) { setPresetMode(false); pend = false; for (const e of h) emit(e); }
        }
        // La pisada puede caer entre las dos lecturas: el preset se ve en una vuelta y la sección en la siguiente.
        if (cycle - loadAt <= 1 || allOff) {
          // Una pisada en LIVE nunca cambia ganancia ni tablas; si cambian junto con una sección, es un preset.
          // Girar GAIN o TYPE también las cambia, pero sin tocar las secciones: eso no dice nada del modo.
          if (changed.length || allOff || cycle - lastFast <= 1) {
            if (cycle - lastFast <= 1) { emit({ type: 'footswitch-revert' }); lastFast = -9; }
            setPresetMode(true);
          }
        } else if (fsWatch.presetMode && changed.length === 1 && !zero && !prevZero && cycle - chgAt > 1) {
          hold = changed;
        } else if (fsWatch.presetMode && changed.length) {
          // Sigue en PRESET: apagar el preset (repisar su footswitch) o volver a cargarlo no cambia ganancia ni tablas.
        } else if (!fsWatch.presetMode && changed.some((e) => e.fs === 'B' || e.fs === 'C') && Math.abs(chAt.B - chAt.C) <= 1 && cycle - bcAt > 3) {
          // B y C a la vez (en la misma vuelta o en la siguiente): es el cambio de modo LIVE → PRESET de la pedalera,
          // no dos pisadas. Se deshacen las escenas que hubieran cambiado y se pasa a PRESET.
          bcAt = cycle; emit({ type: 'footswitch-combo', keys: 'BC' }); setPresetMode(true); loaded = null;
          log('B+C: la pedalera pasa a PRESET');
        } else {
          if (changed.length === 1) setPresetMode(false);
          for (const e of changed) if (!e.sent) emit(e);
        }
        // En PRESET, cada pisada (cargar un preset o apagarlo) se avisa con el preset que fue, cuando se asienta.
        if (fsWatch.presetMode && cycle !== bcAt && (changed.length || presetLoad)) pend = true;
        else if (pend && fsWatch.presetMode) {
          pend = false;
          const kind = zero ? 'bypass' : 'load';
          if (kind === 'load') loaded = { preset: whichPreset(last.gain, secs, last.tbl), sig: [last.gain, last.tbl, ...secs].join('|') };
          const e = { type: 'presetfs', kind, preset: loaded ? loaded.preset : null, sig: loaded ? loaded.sig : null };
          emit(e); log('PRESET: ' + (kind === 'load' ? 'carga' : 'apaga') + ' preset ' + (e.preset == null ? '?' : 'ABC'[e.preset]) + ' (secciones ' + secs.join('') + ', ganancia ' + last.gain + ')');
        } else pend = false;
        prevZero = zero; if (changed.length || presetLoad) chgAt = cycle;
        fsWatch.polls++; fsWatch.last = { ...last };
        fsWatch.readMs = fsWatch.readMs ? fsWatch.readMs * 0.9 + (performance.now() - c0) * 0.1 : performance.now() - c0;
      } catch (err) {
        fsWatch.fails++; failRow++; for (const k in last) delete last[k]; sig = null; fsWatch.last = null;
        log('lectura de footswitches falló (' + failRow + ' seguidas): ' + err.message);
        calmUntil = performance.now() + 30000;   // tras un fallo, 30 s con más respiro entre vueltas
        if (failRow >= 4 && gen === fsGen) {
          failRow = 0;
          if (!await stillThere()) { disconnect('La pedalera no responde: desconecta su USB y vuelve a conectarlo'); }
        } else await sleep(500);
      }
    } else { for (const k in last) delete last[k]; sig = null; fsWatch.last = null; }
    const p0 = performance.now();
    await sleep(state.connected ? (performance.now() < calmUntil ? Math.max(fsWatch.pause, 60) : fsWatch.pause) : 300);
    fsWatch.cycleMs = fsWatch.readMs + (performance.now() - p0);
  }
}
// ¿Contesta todavía? (identificación, con una pausa antes para que se recupere).
async function stillThere() {
  await sleep(600);
  for (let i = 0; i < 2; i++) {
    try { const r = await exclusive(() => request(identify(), 0x11, 1200), true); if (r && r.cmd === 0x11) { log('la pedalera sigue respondiendo'); return true; } } catch (_) {}
    await sleep(500);
  }
  log('la pedalera no contesta a la identificación');
  return false;
}
