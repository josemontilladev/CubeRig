// Afina los bancos de sonido midiendo con el motor real (render sin tarjeta de sonido).
// Uso: node scripts/tune.mjs <di.wav> [--write] [--only=nombre,nombre]
// Para cada escena toca una guitarra grabada (DI) con delay, reverb y mod apagados y mide:
//  · fizz: energía 5–10 kHz frente a 1–3 kHz (lo que suena «plástico» o digital),
//  · top: energía por encima de 10 kHz frente a 1–3 kHz,
//  · boom: 60–150 Hz frente a 300 Hz–1 kHz (graves que retumban),
//  · thd: distorsión con un seno de 196 Hz a −16 dBFS (solo en los clean: tienen que quedar limpios),
//  · nivel: RMS de 100 Hz–8 kHz, para igualar el volumen entre escenas y bancos.
// Con --write guarda en src/banksTune.js los ajustes (cortes, aire, presencia, entrada y volumen).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DEF_P, SOUND_BANKS0 } from '../src/banks.js';

const SR = 48000;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const LIB = path.join(process.env.APPDATA, 'CubeRig', 'library');
const TMP = path.join(process.env.TEMP || ROOT, 'cuberig-tune'); fs.mkdirSync(TMP, { recursive: true });
const args = process.argv.slice(2);
const DI = args.find((a) => !a.startsWith('--'));
const WRITE = args.includes('--write');
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const fwd = (p) => p.split('\\').join('/');

// ── WAV ──
function wav(samples, file) { const b = Buffer.alloc(44 + samples.length * 4); b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 4, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 4, 40); samples.forEach((v, i) => b.writeFloatLE(v, 44 + i * 4)); fs.writeFileSync(file, b); }
function readWav(file) { const b = fs.readFileSync(file); let o = 12, ch = 1, fmt = 3, bits = 32, data = null; while (o < b.length) { const id = b.toString('ascii', o, o + 4), n = b.readUInt32LE(o + 4); if (id === 'fmt ') { fmt = b.readUInt16LE(o + 8); ch = b.readUInt16LE(o + 10); bits = b.readUInt16LE(o + 22); } if (id === 'data') data = b.subarray(o + 8, o + 8 + n); o += 8 + n + (n & 1); } const bps = bits / 8, N = Math.floor(data.length / bps / ch), out = new Float32Array(N); for (let i = 0; i < N; i++) out[i] = fmt === 3 ? data.readFloatLE(i * bps * ch) : data.readInt16LE(i * bps * ch) / 32768; return out; }

// ── Espectro (Welch, FFT 4096 con ventana de Hann) ──
function fft(re, im) { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } } for (let len = 2; len <= n; len <<= 1) { const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let j = 0; j < len / 2; j++) { const ur = re[i + j], ui = im[i + j], vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci, vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr; re[i + j] = ur + vr; im[i + j] = ui + vi; re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } } }
function spectrum(y) { const N = 4096, P = new Float64Array(N / 2); const w = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); for (let s = 0; s + N <= y.length; s += N / 2) { const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[i] = y[s + i] * w[i]; fft(re, im); for (let k = 0; k < N / 2; k++) P[k] += re[k] * re[k] + im[k] * im[k]; } return P; }
const band = (P, lo, hi) => { const df = SR / 4096; let s = 0; for (let k = Math.ceil(lo / df); k <= Math.floor(hi / df); k++) s += P[k]; return 10 * Math.log10(s + 1e-30); };
function metrics(y) { const P = spectrum(y), mid = band(P, 1000, 3000); return { fizz: band(P, 5000, 10000) - mid, top: band(P, 10000, 16000) - mid, boom: band(P, 60, 150) - band(P, 300, 1000), lvl: band(P, 100, 8000) - 10 * Math.log10(y.length) - 33 }; }
function thd(y, f) { const a0 = SR, a1 = SR * 2.5; let c = 0, s = 0, n = 0; for (let i = a0; i < a1; i++) { const w = 2 * Math.PI * f * i / SR; c += y[i] * Math.cos(w); s += y[i] * Math.sin(w); n++; } c *= 2 / n; s *= 2 / n; let r = 0, t = 0; for (let i = a0; i < a1; i++) { const w = 2 * Math.PI * f * i / SR, fit = c * Math.cos(w) + s * Math.sin(w); r += (y[i] - fit) ** 2; t += y[i] ** 2; } return 10 * Math.log10(r / t + 1e-12); }

// ── Motor ──
const eng = spawn(path.join(ROOT, 'bin', 'cuberig-engine.exe'), [], { stdio: ['pipe', 'pipe', 'inherit'] });
const q = []; let rl = '';
eng.stdout.on('data', (d) => { rl += d; let k; while ((k = rl.indexOf('\n')) >= 0) { const l = rl.slice(0, k); rl = rl.slice(k + 1); try { q.push(JSON.parse(l)); } catch (_) {} } });
const cmd = (o) => eng.stdin.write(JSON.stringify(o) + '\n');
const wait = (ev) => new Promise((res) => { const t = setInterval(() => { const i = q.findIndex((e) => e.ev === ev); if (i >= 0) { clearInterval(t); res(q.splice(i, 1)[0]); } }, 5); });
const loaded = new Set();
async function load(kind, slot, it) {
  if (!it) return null; if (loaded.has(it.key)) return it;
  const f = path.join(LIB, it.key + (kind === 'nam' ? '.nam' : '.ir')); if (!fs.existsSync(f)) return null;
  if (kind === 'nam') { cmd({ cmd: 'nam', slot, key: it.key, name: it.name, preload: true, model: JSON.parse(fs.readFileSync(f, 'utf8')) }); await wait('nam'); }
  else { cmd({ cmd: 'ir', key: it.key, preload: true, samples: fs.readFileSync(f, 'utf8') }); await wait('ir'); }
  loaded.add(it.key); return it;
}
async function render(inFile) { const out = path.join(TMP, 'out.wav'); cmd({ cmd: 'render', in: fwd(inFile), out: fwd(out) }); await wait('render'); return readWav(out); }

// ── Biblioteca: misma búsqueda que la app (nombre exacto y luego «contiene») ──
const idx = JSON.parse(fs.readFileSync(path.join(LIB, 'index.json'), 'utf8')); const lib = Array.isArray(idx) ? idx : (idx.items || Object.values(idx));
const find = (kind, words) => { if (!words) return null; for (const w of words) { const x = lib.find((it) => it.kind.startsWith(kind) && it.name.toLowerCase() === w); if (x) return x; } for (const w of words) { const x = lib.find((it) => it.kind.startsWith(kind) && it.name.toLowerCase().includes(w)); if (x) return x; } return null; };
const CAB_PICK = ['dauntless', '2x12', '1x12', 'v30', 'greenback', 'blue'];

// ── Señales de prueba ──
const di = readWav(DI); const diCut = di.subarray(0, Math.min(di.length, SR * 8)); const DIF = path.join(TMP, 'di.wav'); wav(diCut, DIF);
const SINE = path.join(TMP, 'sine.wav'); { const N = SR * 3, a = Math.pow(10, -16 / 20), y = new Float32Array(N); for (let i = 0; i < N; i++) y[i] = a * Math.min(1, i / (SR * 0.01)) * Math.sin(2 * Math.PI * 196 * i / SR); wav(y, SINE); }

// ── Objetivos ──
const kindOf = (name) => /clean|limpio/i.test(name) ? 'clean' : /lead|solo/i.test(name) ? 'lead' : 'drive';
// fizz/top: tope de agudos «digitales»; floor: el corte de agudos nunca baja de ahí (si no, queda apagado).
const T = { clean: { fizz: -6, top: -30, boom: -6, floor: 9000, minAir: 0, vol: 0 }, drive: { fizz: -17, top: -45, boom: -8, floor: 6500, vol: 1 }, lead: { fizz: -16, top: -45, boom: -8, floor: 6500, vol: 2.5 } };
const MOVABLE = ['pedal', 'pedal2', 'pedal3', 'amp', 'cab', 'eq', 'mod'];

async function setScene(w) {
  const amp = await load('nam', 'amp', find('nam', w.amp));
  const pedal = await load('nam', 'pedal', find('nam', w.pedal));
  const cabIt = w.cab === false ? null : (find('ir', w.cab) || find('ir', CAB_PICK));
  const cab = cabIt ? await load('ir', null, cabIt) : null;
  cmd({ cmd: 'use', pedal: pedal?.key || null, pedal2: null, pedal3: null, amp: amp?.key || null, cab: cab?.key || null, order: MOVABLE });
  return { amp, pedal, cab };
}
async function measure(p) { cmd({ cmd: 'set', ...p, master: 0, gateOn: false, delayOn: false, reverbOn: false, modOn: false }); return metrics(await render(DIF)); }

(async () => {
  const out = {}, rows = [];
  let ref = null, refVol = 0;
  for (const b of SOUND_BANKS0) for (const w of b.scenes) {
    if (ONLY.length && !ONLY.some((o) => w.name.toLowerCase().includes(o.toLowerCase()))) continue;
    const kind = kindOf(w.name), t = T[kind];
    const g = await setScene(w); if (!g.amp) { rows.push(`${w.name}: SIN AMPLI`); continue; }
    let p = { ...DEF_P, ...w.p, pedalOn: !!g.pedal, cabOn: !!g.cab };
    const before = await measure(p);
    // Clean: la menor atenuación de entrada que lo deja limpio (≤ −35 dB de distorsión a −16 dBFS).
    if (kind === 'clean') {
      for (const pad of [0, -6, -12, -18]) {
        cmd({ cmd: 'set', ...p, input: pad, ampLevel: 0, master: 0, gateOn: false, delayOn: false, reverbOn: false, modOn: false, compOn: false });
        const d = thd(await render(SINE), 196);
        p.input = pad; p.ampLevel = Math.round(-pad * 2 / 3); p.thd = Math.round(d);
        if (d <= -35) break;
      }
    }
    // Brillo artificial: aire y presencia con tope.
    p.air = Math.min(p.air ?? 0, 1.5); p.presence = Math.min(p.presence ?? 0, 4);
    let m = await measure(p);
    const lc0 = p.lowCut;
    for (let it = 0; it < 10; it++) {
      let ch = false;
      if (m.fizz > t.fizz + 1 || m.top > t.top + 2) {
        if (p.air > (t.minAir ?? -2)) { p.air -= 1; ch = true; }
        else if (p.highCut > t.floor) { p.highCut = Math.max(t.floor, Math.round(p.highCut * 0.92 / 100) * 100); ch = true; }
        else if (p.presence > -2) { p.presence -= 1; ch = true; }
      } else if (m.fizz < t.fizz - 6 && p.air < 1.5) { p.air += 1; ch = true; }
      if (m.boom > t.boom + 1 && p.lowCut < 140) { p.lowCut = Math.min(140, p.lowCut + 10); ch = true; }
      if (!ch) break;
      m = await measure(p);
    }
    void lc0;
    // Volumen: igual entre bancos (el clean del Worship es la referencia) y +1 / +2,5 dB en crunch y lead.
    if (ref == null) { ref = m.lvl - p.volume; refVol = p.volume; }   // la primera escena (Worship clean) es la referencia
    const want = ref + refVol + t.vol - (m.lvl - p.volume);
    const vol = Math.max(-30, Math.min(6, Math.round(Math.max(w.p.volume - 5, Math.min(w.p.volume + 5, want)) * 2) / 2));
    const res = { input: p.input, ampLevel: p.ampLevel, lowCut: p.lowCut, highCut: p.highCut, air: p.air, presence: p.presence, volume: vol };
    out[w.name] = res;
    rows.push(`${w.name.padEnd(18)} ${kind.padEnd(5)} fizz ${before.fizz.toFixed(1)}→${m.fizz.toFixed(1)} top ${before.top.toFixed(1)}→${m.top.toFixed(1)} boom ${before.boom.toFixed(1)}→${m.boom.toFixed(1)} | hc ${w.p.highCut ?? DEF_P.highCut}→${p.highCut} lc ${w.p.lowCut ?? DEF_P.lowCut}→${p.lowCut} air ${w.p.air ?? 0}→${p.air} in ${p.input}${p.thd != null ? ` (thd ${p.thd})` : ''} vol ${w.p.volume}→${vol}`);
    console.log(rows[rows.length - 1]);
  }
  if (WRITE) {
    const file = path.join(ROOT, 'src', 'banksTune.js');
    fs.writeFileSync(file, '// Generado por scripts/tune.mjs: no editar a mano.\n// Cortes, aire y presencia medidos para quitar lo «plástico»; volumen igualado entre bancos.\nexport const TUNE = ' + JSON.stringify(out, null, 1) + ';\n');
    console.log('Guardado', Object.keys(out).length, 'escenas en', file);
  }
  eng.kill(); process.exit(0);
})();
