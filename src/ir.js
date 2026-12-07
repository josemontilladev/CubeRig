// ─────────────────────────────────────────────────────────────────────────
// IR para la Cube Baby: la pedalera usa 512 muestras float32 a 48 kHz (10,7 ms)
// precedidas de un float de «distancia». Aquí:
//   parseWav(bytes)      → { rate, channels, bits, samples (1.er canal, float) }
//   prepareIr(wav, opts) → 512 muestras listas + datos para enseñar (energía, etc.)
//   livePayload(ir)      → 2052 bytes para probarla en vivo (tipo 4, 0x768)
//   response(samples)    → curva de frecuencia en dB para dibujar
// Ideas tomadas de walbertfreitas/cubebaby-editor y MrGariZack/cubecontrol (MIT):
// remuestrear a 48 kHz y pasar a fase mínima antes de recortar.
// ─────────────────────────────────────────────────────────────────────────

export const IR_RATE = 48000;
export const IR_TAPS = 512;
export const IR_DISTANCE = 0.5;

/** WAV (PCM 8/16/24/32, float 32/64, WAVE_FORMAT_EXTENSIBLE) → primer canal en float. */
export function parseWav(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (u8.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('No es un archivo WAV');
  let fmt = null, data = null;
  for (let o = 12; o + 8 <= u8.length;) {
    const id = tag(o), size = dv.getUint32(o + 4, true), body = o + 8;
    if (id === 'fmt ') {
      let format = dv.getUint16(body, true);
      if (format === 0xfffe && size >= 26) format = dv.getUint16(body + 24, true);
      fmt = { format, channels: dv.getUint16(body + 2, true), rate: dv.getUint32(body + 4, true), bits: dv.getUint16(body + 14, true) };
    } else if (id === 'data') {
      data = { start: body, size: Math.min(size, u8.length - body) };
    }
    o = body + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('WAV incompleto (falta «fmt» o «data»)');
  const { format, channels, rate, bits } = fmt;
  const bps = bits / 8, frame = bps * channels;
  if (!channels || !rate || !bps) throw new Error('WAV con formato raro');
  const n = Math.floor(data.size / frame);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = data.start + i * frame;
    let v;
    if (format === 3) v = bits === 64 ? dv.getFloat64(p, true) : dv.getFloat32(p, true);
    else if (format === 1) {
      if (bits === 8) v = (u8[p] - 128) / 128;
      else if (bits === 16) v = dv.getInt16(p, true) / 32768;
      else if (bits === 24) { let x = u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16); if (x & 0x800000) x -= 0x1000000; v = x / 8388608; }
      else if (bits === 32) v = dv.getInt32(p, true) / 2147483648;
      else throw new Error(`WAV de ${bits} bits no soportado`);
    } else throw new Error('WAV comprimido: guárdalo como PCM o float');
    s[i] = Number.isFinite(v) ? v : 0;
  }
  if (!n) throw new Error('El WAV no tiene muestras');
  return { rate, channels, bits, float: format === 3, samples: s };
}

/** Remuestreo con sinc enventanado (Blackman), con filtro anti-aliasing al bajar. */
export function resample(x, from, to = IR_RATE) {
  if (from === to) return Float32Array.from(x);
  const ratio = to / from, n = Math.max(1, Math.round(x.length * ratio));
  const cut = Math.min(1, ratio) * 0.97, half = 32, y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = i / ratio, i0 = Math.floor(c);
    let acc = 0;
    for (let k = i0 - half + 1; k <= i0 + half; k++) {
      if (k < 0 || k >= x.length) continue;
      const t = c - k, w = 0.42 + 0.5 * Math.cos(Math.PI * t / half) + 0.08 * Math.cos(2 * Math.PI * t / half);
      const si = t === 0 ? 1 : Math.sin(Math.PI * cut * t) / (Math.PI * cut * t);
      acc += x[k] * cut * si * (Math.abs(t) < half ? w : 0);
    }
    y[i] = acc;
  }
  return y;
}

// FFT compleja in situ (radix 2). re, im: Float64Array de tamaño potencia de 2.
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
const pow2 = (n) => { let p = 1; while (p < n) p <<= 1; return p; };

/**
 * Fase mínima por cepstro real: misma respuesta en frecuencia, pero la energía se
 * concentra al principio, así que al recortar a 512 muestras se pierde mucho menos.
 */
export function minimumPhase(x) {
  const N = pow2(Math.max(8192, x.length * 4));
  const re = new Float64Array(N), im = new Float64Array(N);
  re.set(x.subarray(0, Math.min(x.length, N)));
  fft(re, im);
  let peak = 0; for (let i = 0; i < N; i++) peak = Math.max(peak, Math.hypot(re[i], im[i]));
  const floor = peak * 1e-5 || 1e-12;
  for (let i = 0; i < N; i++) { re[i] = Math.log(Math.max(floor, Math.hypot(re[i], im[i]))); im[i] = 0; }
  fft(re, im, true);                                    // cepstro real
  for (let i = 1; i < N / 2; i++) { re[i] *= 2; im[i] *= 2; }
  for (let i = N / 2 + 1; i < N; i++) { re[i] = 0; im[i] = 0; }
  fft(re, im);                                          // espectro logarítmico de fase mínima
  for (let i = 0; i < N; i++) { const m = Math.exp(re[i]), a = im[i]; re[i] = m * Math.cos(a); im[i] = m * Math.sin(a); }
  fft(re, im, true);
  return Float32Array.from(re.subarray(0, x.length));
}

const energy = (x, n = x.length) => { let e = 0; for (let i = 0; i < Math.min(n, x.length); i++) e += x[i] * x[i]; return e; };

/** Recorta silencio inicial (lo que queda por debajo de −60 dB del pico antes del impulso). */
function trimLead(x) {
  let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
  const th = peak * 0.001; let i = 0;
  while (i < x.length && Math.abs(x[i]) < th) i++;
  return i > 0 ? x.subarray(Math.max(0, i - 2)) : x;
}

/**
 * WAV leído → IR de la pedalera.
 * opts.minPhase: 'auto' (si gana energía), true o false.
 */
export function prepareIr(wav, opts = {}) {
  const at48 = trimLead(resample(wav.samples, wav.rate, IR_RATE));
  const total = energy(at48) || 1;
  const keptLinear = energy(at48, IR_TAPS) / total;
  let mp = null, keptMin = keptLinear;
  if (opts.minPhase !== false && at48.length > IR_TAPS) { mp = minimumPhase(at48); keptMin = energy(mp, IR_TAPS) / total; }
  const useMin = opts.minPhase === true ? !!mp : opts.minPhase === false ? false : !!mp && keptMin > keptLinear + 0.005;
  const src = useMin ? mp : at48;
  const out = new Float32Array(IR_TAPS);
  out.set(src.subarray(0, IR_TAPS));
  // Final suave en las últimas 48 muestras (1 ms) para que el recorte no suene a clic.
  if (src.length > IR_TAPS) for (let i = 0; i < 48; i++) out[IR_TAPS - 48 + i] *= 0.5 + 0.5 * Math.cos(Math.PI * (i + 1) / 48);
  // Pico a 1,0, igual que las IR de fábrica.
  let peak = 0; for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let i = 0; i < IR_TAPS; i++) out[i] /= peak;
  return {
    samples: out,
    minPhase: useMin,
    canMinPhase: !!mp,
    kept: useMin ? keptMin : keptLinear,
    keptLinear, keptMin,
    sourceRate: wav.rate, sourceBits: wav.bits, sourceChannels: wav.channels,
    sourceMs: wav.samples.length / wav.rate * 1000,
    resampled: wav.rate !== IR_RATE,
  };
}

/** 2052 bytes: distancia (float32) + 512 muestras float32, little-endian. */
export function livePayload(samples, distance = IR_DISTANCE) {
  const b = new Uint8Array(4 + IR_TAPS * 4), dv = new DataView(b.buffer);
  dv.setFloat32(0, distance, true);
  for (let i = 0; i < IR_TAPS; i++) dv.setFloat32(4 + i * 4, samples[i] || 0, true);
  return b;
}

/** 2056 bytes para guardar en un hueco: u8 0, 3 de relleno, distancia (float32) y 512 muestras float32. */
export function romRecord(samples, distance = IR_DISTANCE) {
  const b = new Uint8Array(8 + IR_TAPS * 4), dv = new DataView(b.buffer);
  dv.setFloat32(4, distance, true);
  for (let i = 0; i < IR_TAPS; i++) dv.setFloat32(8 + i * 4, samples[i] || 0, true);
  return b;
}

/** Sector de IR leído de la pedalera (u8 marca, 3 relleno, float distancia, 512 float) → muestras. */
export function parseIrRecord(bytes) {
  const u8 = Uint8Array.from(bytes), dv = new DataView(u8.buffer);
  if (u8.length < 8 + IR_TAPS * 4) return null;
  const distance = dv.getFloat32(4, true), s = new Float32Array(IR_TAPS);
  let bad = 0;
  for (let i = 0; i < IR_TAPS; i++) { const v = dv.getFloat32(8 + i * 4, true); if (Number.isFinite(v) && Math.abs(v) < 64) s[i] = v; else bad++; }
  return { flag: u8[0], distance: Number.isFinite(distance) ? distance : IR_DISTANCE, samples: s, empty: bad > IR_TAPS / 2 };
}

/** Respuesta en frecuencia (dB, 0 dB = máximo) en `points` frecuencias logarítmicas de 40 Hz a 20 kHz. */
export function response(samples, points = 120, rate = IR_RATE) {
  const N = 4096, re = new Float64Array(N), im = new Float64Array(N);
  re.set(samples.subarray(0, Math.min(samples.length, N)));
  fft(re, im);
  const mag = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  const out = [];
  let max = -Infinity;
  for (let p = 0; p < points; p++) {
    const f = 40 * Math.pow(20000 / 40, p / (points - 1));
    const lo = f / 1.06, hi = f * 1.06;             // promedio en ~1/6 de octava
    let a = 0, c = 0;
    for (let k = Math.max(1, Math.floor(lo / rate * N)); k <= Math.min(N / 2 - 1, Math.ceil(hi / rate * N)); k++) { a += mag[k] * mag[k]; c++; }
    const db = 10 * Math.log10((c ? a / c : 0) + 1e-12);
    out.push({ f, db }); if (db > max) max = db;
  }
  for (const o of out) o.db -= max;
  return out;
}

/** Muestras → WAV mono float32 a 48 kHz (para exportar copias de seguridad). */
export function toWav(samples, rate = IR_RATE) {
  const n = samples.length, b = new Uint8Array(44 + n * 4), dv = new DataView(b.buffer);
  const w = (o, s) => { for (let i = 0; i < 4; i++) b[o + i] = s.charCodeAt(i); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 3, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 32, true);
  w(36, 'data'); dv.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) dv.setFloat32(44 + i * 4, samples[i], true);
  return b;
}

/**
 * IR para el motor del portátil: 48 kHz, sin silencio inicial, cola recortada donde
 * cae 60 dB (máx. 8192 muestras = 170 ms), final suave y energía 1 (volumen parejo entre IR).
 */
export function prepareCabIr(wav, maxTaps = 8192) {
  let s = trimLead(resample(wav.samples, wav.rate, IR_RATE));
  let total = 0; for (const v of s) total += v * v;
  let acc = 0, end = s.length;
  for (let i = 0; i < s.length; i++) { acc += s[i] * s[i]; if (acc >= total * 0.999999) { end = i + 1; break; } }
  const n = Math.max(64, Math.min(maxTaps, end));
  const out = new Float32Array(n); out.set(s.subarray(0, n));
  const fade = Math.min(256, n >> 2);
  for (let i = 0; i < fade; i++) out[n - fade + i] *= 0.5 + 0.5 * Math.cos(Math.PI * (i + 1) / fade);
  let e = 0; for (const v of out) e += v * v;
  const k = e > 0 ? 1 / Math.sqrt(e) : 1;
  for (let i = 0; i < n; i++) out[i] *= k;
  let kept = 0; for (let i = 0; i < n; i++) kept += s[i] * s[i];
  return { samples: out, ms: n / IR_RATE * 1000, kept: total ? kept / total : 1, sourceRate: wav.rate };
}
export function floatsToBase64(f32) {
  const u8 = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
  let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function base64ToFloats(b64) { const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return new Float32Array(u8.buffer); }
