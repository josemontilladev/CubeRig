import { test } from 'node:test';
import assert from 'node:assert/strict';
import { to7, from7, identify, readMem, writeMem, parse, readReply, packet, sysex } from '../src/proto.js';
import { decodePreset, encodePreset, FACTORY, liveAddr } from '../src/model.js';

const hex = (a) => a.map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');

test('empaquetado de 7 bits igual que CubeSuite', () => {
  assert.equal(hex([0xf0, ...to7([0x12, 0x34, 0xab, 0xcd]), 0xf7]), 'F0 12 68 2C 6D 0C F7');
  assert.equal(hex(identify()), 'F0 00 32 45 00 00 00 40 7F F7');
  assert.equal(hex(readMem(5, 0, 0x30)), 'F0 00 32 0D 41 00 00 40 02 00 00 00 00 00 06 00 00 4A 01 F7');
  // Edición en vivo: preset 0, VOLUME = 0x50 (offset 5) en la dirección con el bit 31.
  assert.equal(hex(writeMem(5, liveAddr(0, 'volume'), [0x50])), 'F0 00 32 09 49 00 00 40 02 05 00 00 00 18 00 00 00 50 48 00 F7');
  const b = [0, 1, 2, 250, 251, 252, 253, 254, 255, 7];
  assert.deepEqual(from7(to7(b)).slice(0, b.length), b);
});

test('lectura de respuestas con su suma de comprobación', () => {
  const data = Array.from({ length: 0x30 }, (_, i) => i);
  const reply = sysex(0x23, [5, 0, 0, 0, 0, 0x30, 0, 0, ...data]);
  const m = parse(reply);
  assert.equal(m.cmd, 0x23); assert.ok(m.ok);
  const r = readReply(m.payload);
  assert.equal(r.type, 5); assert.equal(r.addr, 0); assert.deepEqual(r.data, data);
  const bad = reply.slice(); bad[bad.length - 2] ^= 0x01;
  assert.ok(!parse(bad) || !parse(bad).ok);
  assert.equal(parse([0x90, 60, 100]), null);
  assert.deepEqual(packet(0x11), [0, 0x59, 0x11, 0, 0, 0, 0xff]);
});

test('presets: los 16 bytes van y vuelven igual', () => {
  for (const f of FACTORY) assert.deepEqual(encodePreset(decodePreset(f)), f);
  const p = decodePreset(FACTORY[0]);
  assert.equal(p.type, 7); assert.equal(p.volume, 0x41); assert.equal(p.ir, 4); assert.equal(p.sw1, 1);
  assert.equal(encodePreset({ ...p, gain: 99 })[1], 7);   // se limita a su rango
});
