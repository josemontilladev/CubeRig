import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOUND_BANKS, DEF_P } from '../src/banks.js';

// Rangos de los mandos (los mismos que usa la app al pintar las perillas).
const R = { input: [-24, 24], volume: [-40, 6], ampLevel: [-12, 12], lowCut: [20, 300], highCut: [3000, 16000], air: [-12, 12], presence: [-12, 12],
  delayMix: [0, 100], reverbMix: [0, 100], reverbDecay: [0.5, 12], compSustain: [0, 100] };

test('cada banco tiene tres escenas con nombre único y ampli', () => {
  const names = SOUND_BANKS.flatMap((b) => b.scenes.map((s) => s.name));
  assert.equal(new Set(names).size, names.length);
  assert.equal(new Set(SOUND_BANKS.map((b) => b.id)).size, SOUND_BANKS.length);
  for (const b of SOUND_BANKS) {
    assert.equal(b.scenes.length, 3, b.id);
    for (const s of b.scenes) assert.ok(Array.isArray(s.amp) && s.amp.length, s.name);
  }
});

test('los ajustes afinados quedan dentro del rango de cada mando', () => {
  for (const b of SOUND_BANKS) for (const s of b.scenes) {
    const p = { ...DEF_P, ...s.p };
    for (const [k, [lo, hi]] of Object.entries(R)) assert.ok(p[k] >= lo && p[k] <= hi, `${s.name}: ${k}=${p[k]}`);
  }
});
