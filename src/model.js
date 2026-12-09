// ─────────────────────────────────────────────────────────────────────────
// Modelo de la Cube Baby (guitarra): 3 presets de 16 bytes en la memoria tipo 5,
// dirección 0. Rangos y orden sacados del editor oficial (CubeSuite V2.8.10).
// Lo marcado «por confirmar» se comprueba con la pedalera encendida.
// ─────────────────────────────────────────────────────────────────────────

// Byte → parámetro.
export const PARAMS = {
  type:   { off: 0, min: 0, max: 8,   name: 'Modelo' },
  gain:   { off: 1, min: 0, max: 7,   name: 'Ganancia' },
  tone:   { off: 2, min: 0, max: 15,  name: 'Tono' },
  reverb: { off: 3, min: 0, max: 15,  name: 'Cantidad' },
  fb:     { off: 4, min: 0, max: 127, name: 'Repeticiones' },
  volume: { off: 5, min: 0, max: 127, name: 'Volumen' },
  time:   { off: 6, min: 0, max: 31,  name: 'Tiempo' },
  mix:    { off: 7, min: 0, max: 118, name: 'Mezcla' },
  mod:    { off: 8, min: 0, max: 15,  name: 'Cantidad' },
  ir:     { off: 9, min: 0, max: 8,   name: 'Gabinete' },
  // Interruptores de sección (los 3 de la pedalera): AMB = gabinete + reverb,
  // FX = modulación + delay, DRIVE = modelo/ganancia/tono. Mapa confirmado por
  // MrGariZack/cubecontrol y GusCfer/guitar-cubebaby-editor (MIT).
  sw3:    { off: 10, min: 0, max: 1 },   // AMB
  sw2:    { off: 11, min: 0, max: 1 },   // FX
  sw1:    { off: 12, min: 0, max: 1 },   // DRIVE
};
export const PRESET_SIZE = 16;
export const PRESET_COUNT = 3;

// 9 preamplificadores (nombres provisionales hasta verlos en la pedalera).
export const AMP_MODELS = ['Clean', 'Clean brillante', 'Crunch', 'Crunch británico', 'Hi-gain', 'Lead', 'Metal', 'Fuzz', 'Acústico'];
// Gabinete: 0 = sin IR, 1–8 = las 8 IR guardadas en la pedalera (cubecontrol, exp. 032).
export const CABS = ['Sin IR', 'Cab 1', 'Cab 2', 'Cab 3', 'Cab 4', 'Cab 5', 'Cab 6', 'Cab 7', 'Cab 8'];

// MOD es bipolar: 0–6 chorus (más profundo hacia 0), 7–8 apagado, 9–15 phaser.
export const MOD_OFF = 8;
export function modLabel(v) { return v < 7 ? 'Chorus ' + (7 - v) : v > 8 ? 'Phaser ' + (v - 8) : 'Apagado'; }

// La cadena, en el orden en que suena. `sw` = interruptor de sección que la enciende;
// efectos con el mismo `sw` se encienden y apagan juntos, como en la pedalera.
export const EFFECTS = [
  { id: 'amp', name: 'Amp', kind: 'amp', color: '#e8a93a',
    desc: 'El preamplificador: modelo, ganancia, tono y volumen del preset. Es el corazón del sonido.',
    params: ['gain', 'tone', 'volume'], model: 'type', sw: 'sw1' },
  { id: 'cab', name: 'Cab', kind: 'cab', color: '#8f7a64',
    desc: 'El gabinete (respuesta al impulso). Elige una de las IR de la pedalera o importa una tuya en WAV. Comparte interruptor (AMB) con la reverb.',
    params: [], model: 'ir', sw: 'sw3' },
  { id: 'mod', name: 'Mod', kind: 'stomp', color: '#6aa7ee', sw: 'sw2',
    desc: 'Modulación: hacia la izquierda chorus, en el centro apagada, hacia la derecha phaser. Comparte interruptor (FX) con el delay.',
    params: ['mod'] },
  { id: 'delay', name: 'Delay', kind: 'stomp', color: '#3cc6c1', sw: 'sw2',
    desc: 'Delay de cinta: tiempo entre repeticiones, cuántas repeticiones y cuánto se mezcla con la señal. Comparte interruptor (FX) con la modulación.',
    params: ['time', 'fb', 'mix'] },
  { id: 'reverb', name: 'Reverb', kind: 'stomp', color: '#8b6fd6', sw: 'sw3',
    desc: 'Reverb: la sala alrededor de la guitarra. Poca para ritmo, más para ambientes y solos. Comparte interruptor (AMB) con el gabinete.',
    params: ['reverb'] },
];

// Presets de fábrica (tabla de CubeSuite).
export const FACTORY = [
  [0x07, 0x07, 0x09, 0x05, 0x34, 0x41, 0x14, 0x1E, 0x07, 0x04, 0x01, 0x01, 0x01, 0, 0, 0],
  [0x04, 0x02, 0x05, 0x05, 0x2C, 0x46, 0x17, 0x1E, 0x07, 0x05, 0x01, 0x01, 0x01, 0, 0, 0],
  [0x01, 0x07, 0x07, 0x05, 0x34, 0x6F, 0x14, 0x0C, 0x05, 0x02, 0x01, 0x01, 0x01, 0, 0, 0],
];

// Presets limpios para el modo Portátil: las tres secciones apagadas, así la pedalera deja pasar la guitarra
// sin su ampli, gabinete ni efectos y solo suena el PC. La ganancia distinta (inaudible con DRIVE apagado)
// sirve para reconocer qué preset se cargó con el pie. El tipo de ampli también cambia (tampoco se oye):
// así una carga mueve a la vez ganancia y tipo, cosa que una perilla sola nunca hace.
// En modo portátil la pedalera va en LIVE y cada pie enciende o apaga una sección: con estos valores AMB
// (gabinete «Sin IR», reverb 0) y FX (delay sin mezcla, MOD apagado) no suenan; DRIVE queda lo más neutro posible.
export const NEUTRAL = [0, 1, 2].map(() => [0, 0, 7, 0, 0, 0x46, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0]);
export const isNeutral = (p) => !p.sw1 && !p.sw2 && !p.sw3 && !p.ir && !p.reverb && !p.mix && p.mod === 8;
// Presets para alabanza: limpio con ambiente, lead con mucho delay y reverb, y overdrive.
// [modelo, ganancia, tono, reverb, repeticiones, volumen, tiempo, mezcla, mod, gabinete, AMB, FX, DRIVE]
export const WORSHIP = {
  names: ['Clean ambiente', 'Lead ambiente', 'Overdrive'],
  presets: [
    [1, 2, 9, 10, 0x30, 0x4C, 0x16, 0x26, 6, 1, 1, 1, 1, 0, 0, 0],   // Clean brillante, chorus suave, delay y reverb amplios
    [5, 4, 10, 13, 0x48, 0x56, 0x16, 0x3C, 8, 2, 1, 1, 1, 0, 0, 0],  // Lead: más ganancia y volumen, delay largo y reverb casi al máximo
    [3, 5, 8, 6, 0x20, 0x4E, 0x16, 0x18, 8, 3, 1, 1, 1, 0, 0, 0],    // Crunch británico: delay discreto y reverb corta
  ],
};

const clampTo = (p, v) => Math.max(p.min, Math.min(p.max, Math.round(Number(v) || 0)));

/** 16 bytes → { type, gain, … }. */
export function decodePreset(bytes) {
  const o = {};
  for (const [k, p] of Object.entries(PARAMS)) o[k] = clampTo(p, bytes[p.off] ?? 0);
  return o;
}
/** { type, gain, … } → 16 bytes. */
export function encodePreset(obj) {
  const b = new Array(PRESET_SIZE).fill(0);
  for (const [k, p] of Object.entries(PARAMS)) b[p.off] = clampTo(p, obj[k]);
  return b;
}
export function clampParam(key, v) { return clampTo(PARAMS[key], v); }

/** Dirección de un byte del preset para editar en vivo (bit 31 = cambio temporal, sin guardar). */
export const liveAddr = (preset, key) => (0x80000000 | (preset * PRESET_SIZE + PARAMS[key].off)) >>> 0;
