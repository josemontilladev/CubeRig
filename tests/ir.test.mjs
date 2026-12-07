import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { parseWav, prepareIr, livePayload, minimumPhase, response, toWav, parseIrRecord, IR_TAPS } from '../src/ir.js';
import { memCheck, parse, sysex } from '../src/proto.js';

test('WAV float de 48 kHz: ida y vuelta', () => {
  const s = new Float32Array(600).map((_, i) => Math.exp(-i / 50) * (i % 2 ? -1 : 1));
  const w = parseWav(toWav(s));
  assert.equal(w.rate, 48000); assert.equal(w.samples.length, 600);
  assert.ok(Math.abs(w.samples[10] - s[10]) < 1e-7);
});

test('IR preparada: 512 muestras, pico 1, carga de 2052 bytes', () => {
  const s = new Float32Array(2000).map((_, i) => Math.exp(-i / 300) * Math.sin(i));
  const ir = prepareIr({ rate: 44100, bits: 32, channels: 1, samples: s });
  assert.equal(ir.samples.length, IR_TAPS);
  assert.ok(Math.abs(Math.max(...ir.samples.map(Math.abs)) - 1) < 1e-6);
  const p = livePayload(ir.samples);
  assert.equal(p.length, 2052);
  assert.ok(Math.abs(new DataView(p.buffer).getFloat32(0, true) - 0.5) < 1e-7);
  const rec = new Uint8Array(8 + 2048); rec.set(p.subarray(0, 4), 4); rec.set(p.subarray(4), 8);
  assert.ok(Math.abs(parseIrRecord(rec).samples[3] - ir.samples[3]) < 1e-7);
});

test('fase mínima: misma respuesta y más energía al principio', () => {
  const x = new Float32Array(3000); for (let i = 200; i < 3000; i++) x[i] = Math.exp(-i / 400) * Math.sin(i * 0.3); x[600] += 2;
  const m = minimumPhase(x), e = (a, n) => a.slice(0, n).reduce((t, v) => t + v * v, 0);
  assert.ok(e(m, 512) / e(m, 3000) > e(x, 512) / e(x, 3000) + 0.1);
  const a = response(x), b = response(m);
  assert.ok(Math.max(...a.map((o, i) => Math.abs(o.db - b[i].db))) < 0.5);
});

// IR de gabinete sintética (siempre) y, si existe la carpeta local test-irs/ (no va en el repo: son IR de terceros), también esas.
test('las IR de prueba se leen', () => {
  const synth = new Float32Array(1500).map((_, i) => Math.exp(-i / 90) * Math.sin(i * 0.9 + Math.sin(i * 0.13) * 2));
  assert.ok(prepareIr(parseWav(toWav(synth))).kept > 0.9, 'sintética');
  const dir = new URL('../test-irs/', import.meta.url);
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.wav'))) {
    const w = parseWav(readFileSync(new URL(f, dir)));
    const ir = prepareIr(w);
    assert.ok(ir.kept > 0.9, f);
  }
});

test('orden 0x24 bien formada', () => {
  const m = parse(memCheck(4, 0x768, 2052));
  assert.equal(m.cmd, 0x24); assert.ok(m.ok);
  assert.deepEqual(m.payload, [4, 0x68, 0x07, 0, 0, 0x04, 0x08, 0, 0]);
  assert.ok(sysex(0x24, m.payload).length > 0);
});
