// ─────────────────────────────────────────────────────────────────────────
// Modo portátil: el sonido lo hace el motor nativo (bin/cuberig-engine.exe) con la
// Cube Baby como tarjeta de sonido. Cadena:
//   Entrada → Puerta → Pedal (NAM) → Amp (NAM) → Gabinete (IR) → EQ → Salida
// (el orden de pedal, amp, gabinete y EQ se puede cambiar arrastrándolos, aquí o desde el móvil)
// Aquí solo va la interfaz; el audio no pasa por la ventana (por eso no hay latencia
// del navegador). Ajustes, modelos e IR se recuerdan en este equipo.
// ─────────────────────────────────────────────────────────────────────────

import { fitChain } from './fit.js';
import { stompHtml, ampHtml, cabHtml, cablesSvg, knobAngle, CAT } from './gear.js';
import { icon } from './icons.js';
import { confirmDialog } from './ui.js';
import { PEDAL_LOOKS, AMP_LOOKS, pedalLook, ampLook, autoPedalLook, autoAmpLook, shortName } from './looks.js';
import { knob } from './knob.js';
import { irGraph } from './irgraph.js';
import { parseWav, prepareCabIr, floatsToBase64, base64ToFloats } from './ir.js';
import * as dev from './device.js';

const E = window.cuberigEngine;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ld = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } };
const sv = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
const fmtDb = (v) => (v > 0 ? '+' : '') + (Math.round(v * 10) / 10).toString().replace('.', ',') + ' dB';

// Perfiles de latencia: el primero es el mejor que acepta la Cube Baby (medido: ~25–30 ms ida y vuelta).
const PROFILES = [
  { id: 'min', name: 'Mínima', period: 96, exclusive: true, note: 'Modo exclusivo, bloques de 2 ms. Mientras suena, otras apps no pueden usar la Cube Baby.' },
  { id: 'low', name: 'Baja', period: 192, exclusive: true, note: 'Modo exclusivo con algo más de margen, por si oyes chasquidos.' },
  { id: 'safe', name: 'Compatible', period: 480, exclusive: false, note: 'Modo compartido de Windows: más latencia, pero otras apps pueden sonar a la vez.' },
];

const BLOCKS = [
  { id: 'input', name: 'Entrada', kind: 'stomp', color: '#5b6770', desc: 'Nivel de la guitarra y puerta de ruido. La puerta va antes del ampli: corta el zumbido sin tocar el sonido mientras tocas. «Mantener» y «Cierre» respetan el final de las notas; «Atenuación» dice cuánto baja el ruido.' },
  { id: 'comp', name: 'Comp', kind: 'stomp', desc: 'Compresor de estudio, en paralelo: iguala la pegada y alarga las notas sin aplastar el ataque. Va después de la puerta, así que no sube el ruido.' },
  { id: 'pedal', name: 'Pedal', kind: 'stomp', color: '#3f9b5a', desc: 'Un pedal capturado con NAM: overdrive, distorsión, fuzz o boost (por ejemplo de TONE3000). Va antes del ampli, como en un equipo real.' },
  { id: 'pedal2', name: 'Pedal 2', kind: 'stomp', color: '#3f9b5a', desc: 'Otro pedal NAM de la biblioteca. Arrástralo para cambiarlo de sitio; el interruptor lo enciende o lo apaga.' },
  { id: 'pedal3', name: 'Pedal 3', kind: 'stomp', color: '#3f9b5a', desc: 'Otro pedal NAM de la biblioteca. Arrástralo para cambiarlo de sitio; el interruptor lo enciende o lo apaga.' },
  { id: 'amp', name: 'Amp', kind: 'amp', desc: 'El amplificador: un modelo NAM (archivo .nam). Usa capturas de solo cabezal («amp» o «preamp») para poner tu propio gabinete después.' },
  { id: 'cab', name: 'Cab', kind: 'cab', desc: 'El gabinete: una IR en WAV a resolución completa (hasta 170 ms), sin el límite de la pedalera. Apágalo si el modelo NAM ya incluye gabinete («full rig»).' },
  { id: 'eq', name: 'EQ', kind: 'stomp', color: '#7a6bd0', desc: 'Ecualizador final y volumen de salida. Doble clic en una perilla la deja en su punto de partida.' },
  { id: 'out', name: 'Salida', kind: 'stomp', desc: 'Volumen master y ganancia de la pedalera: valen para todas las escenas y bancos a la vez, sin cambiar cómo suenan entre ellas. Un limitador a −1 dBFS evita que sature.' },
  { id: 'mod', name: 'Mod', kind: 'stomp', desc: 'Modulación: chorus, flanger, phaser, trémolo, vibrato, rotativo, uni-vibe, trémolo armónico o auto-wah. Arrástralo para cambiarlo de sitio: después del ampli suena como en el loop de efectos; antes, como un pedal delante del ampli.' },
  { id: 'delay', name: 'Delay', kind: 'stomp', desc: 'Delay al final de la cadena: de cinta, analógico (oscuro y saturado), digital (limpio), modulado, reverso o lo-fi. Al apagarlo, o al pasar a una escena sin delay, las repeticiones se cortan. «Tap» marca el tempo con la subdivisión elegida.' },
  { id: 'reverb', name: 'Reverb', kind: 'stomp', desc: 'Reverb después del delay: hall amplio, sala, plate, muelle como el de un ampli, gated o ambiente. Al apagarla, o al pasar a una escena sin reverb, la cola se corta.' },
];
// Ambiente: siempre al final de la cadena (no se reordena).
const AMBIENT = ['delay', 'reverb'];
// Bloques con su interruptor propio: el compresor al principio, la modulación (se puede mover) y el ambiente al final.
const SWITCHED = ['comp', 'mod', ...AMBIENT];
// Tipos de modulación, delay y reverb. Al elegir una modulación se ponen ajustes de partida para ese tipo.
const MOD_TYPES = [['Chorus', { modRate: 0.8, modDepth: 45, modMix: 50, modFb: 0 }], ['Flanger', { modRate: 0.25, modDepth: 70, modMix: 50, modFb: 55 }],
  ['Phaser', { modRate: 0.5, modDepth: 60, modMix: 50, modFb: 40 }], ['Trémolo', { modRate: 4.5, modDepth: 50, modMix: 100, modFb: 0 }], ['Vibrato', { modRate: 5, modDepth: 30, modMix: 100, modFb: 0 }],
  ['Rotativo', { modRate: 0.8, modDepth: 70, modMix: 100, modFb: 0 }], ['Uni-vibe', { modRate: 1.2, modDepth: 70, modMix: 50, modFb: 0 }],
  ['Trém. armónico', { modRate: 4, modDepth: 60, modMix: 100, modFb: 0 }], ['Auto-wah', { modRate: 1, modDepth: 50, modMix: 100, modFb: 50 }]];
const DELAY_TYPES = ['Cinta', 'Analógico', 'Digital', 'Modulado', 'Reverso', 'Lo-fi'];
const REVERB_TYPES = ['Hall', 'Sala', 'Plate', 'Muelle', 'Gated', 'Ambiente'];
// Presets de los efectos propios, para probar desde la biblioteca: [nombre, descripción, ajustes].
const FX_PRESETS = {
  mod: [
    ['Chorus suave', 'Ensancha los limpios sin notarse', { modType: 0, modRate: 0.6, modDepth: 35, modMix: 40, modFb: 0 }],
    ['Chorus 80s', 'Brillante y amplio, de los ochenta', { modType: 0, modRate: 1.1, modDepth: 60, modMix: 55, modFb: 0 }],
    ['Chorus profundo', 'Lento y marcado, casi un vibrato', { modType: 0, modRate: 0.35, modDepth: 90, modMix: 60, modFb: 0 }],
    ['Flanger lento', 'Barrido suave tipo avión', { modType: 1, modRate: 0.15, modDepth: 70, modMix: 50, modFb: 50 }],
    ['Flanger metálico', 'Mucha realimentación, muy marcado', { modType: 1, modRate: 0.3, modDepth: 85, modMix: 55, modFb: 80 }],
    ['Flanger sutil', 'Movimiento ligero para riffs', { modType: 1, modRate: 0.5, modDepth: 40, modMix: 35, modFb: 25 }],
    ['Phaser clásico', 'Un solo mando, el de toda la vida', { modType: 2, modRate: 0.5, modDepth: 60, modMix: 50, modFb: 20 }],
    ['Phaser lento', 'Barrido largo para ambientes', { modType: 2, modRate: 0.18, modDepth: 80, modMix: 50, modFb: 45 }],
    ['Phaser rápido', 'Funk y rasgueos con movimiento', { modType: 2, modRate: 3.5, modDepth: 55, modMix: 50, modFb: 30 }],
    ['Trémolo de ampli', 'Como el de un combo clásico', { modType: 3, modRate: 4.5, modDepth: 50, modMix: 100, modFb: 0 }],
    ['Trémolo lento', 'Pulso amplio para baladas', { modType: 3, modRate: 2.2, modDepth: 70, modMix: 100, modFb: 0 }],
    ['Trémolo cortado', 'Rápido y profundo, casi un corte', { modType: 3, modRate: 8, modDepth: 95, modMix: 100, modFb: 0 }],
    ['Vibrato suave', 'Afinación que ondula un poco', { modType: 4, modRate: 4.5, modDepth: 25, modMix: 100, modFb: 0 }],
    ['Vibrato marcado', 'Ondulación clara, sonido antiguo', { modType: 4, modRate: 6, modDepth: 55, modMix: 100, modFb: 0 }],
    ['Rotativo lento', 'Altavoz giratorio de órgano, despacio', { modType: 5, modRate: 0.8, modDepth: 70, modMix: 100, modFb: 0 }],
    ['Rotativo rápido', 'Altavoz giratorio a toda velocidad', { modType: 5, modRate: 6.5, modDepth: 75, modMix: 100, modFb: 0 }],
    ['Rotativo suave', 'Giro lento y sutil para limpios', { modType: 5, modRate: 1.2, modDepth: 40, modMix: 70, modFb: 0 }],
    ['Uni-vibe', 'El latido líquido de los 60', { modType: 6, modRate: 1.2, modDepth: 70, modMix: 50, modFb: 0 }],
    ['Uni-vibe lento', 'Ondas lentas y profundas', { modType: 6, modRate: 0.6, modDepth: 90, modMix: 55, modFb: 0 }],
    ['Uni-vibe vibrato', 'Solo la señal modulada', { modType: 6, modRate: 3, modDepth: 60, modMix: 100, modFb: 0 }],
    ['Trémolo armónico', 'Graves y agudos laten a destiempo', { modType: 7, modRate: 4, modDepth: 60, modMix: 100, modFb: 0 }],
    ['Trémolo armónico lento', 'Pulso suave y amplio', { modType: 7, modRate: 2, modDepth: 80, modMix: 100, modFb: 0 }],
    ['Auto-wah funk', 'Se abre con cada golpe de púa', { modType: 8, modRate: 1, modDepth: 55, modMix: 100, modFb: 60 }],
    ['Auto-wah suave', 'Filtro sutil para rasgueos', { modType: 8, modRate: 1, modDepth: 35, modMix: 70, modFb: 30 }],
    ['Envelope intenso', 'Mucha resonancia, muy marcado', { modType: 8, modRate: 1, modDepth: 85, modMix: 100, modFb: 85 }],
  ],
  delay: [
    ['Slapback', 'Un rebote corto, rockabilly y country', { delayType: 2, delayMs: 110, delayFb: 5, delayMix: 30, delayTone: 6, delayMod: 0, delayLowCut: 120 }],
    ['Cinta clásica', 'Repeticiones que se oscurecen', { delayType: 0, delayMs: 380, delayFb: 30, delayMix: 25, delayTone: 4.5, delayMod: 20, delayLowCut: 150 }],
    ['Eco de cinta', 'Más repeticiones y vaivén', { delayType: 0, delayMs: 480, delayFb: 50, delayMix: 30, delayTone: 3.5, delayMod: 35, delayLowCut: 200 }],
    ['Analógico cálido', 'Oscuro y redondo, se funde con la nota', { delayType: 1, delayMs: 420, delayFb: 35, delayMix: 25, delayTone: 3, delayMod: 15, delayLowCut: 150 }],
    ['Analógico corto', 'Engorda los solos', { delayType: 1, delayMs: 220, delayFb: 25, delayMix: 22, delayTone: 3, delayMod: 10, delayLowCut: 150 }],
    ['Digital limpio', 'Repeticiones claras e iguales', { delayType: 2, delayMs: 500, delayFb: 30, delayMix: 22, delayTone: 8, delayMod: 0, delayLowCut: 200 }],
    ['Corchea con puntillo', 'El de worship, a 120 BPM', { delayType: 2, delayMs: 375, delaySub: 0.75, delayFb: 35, delayMix: 28, delayTone: 6, delayMod: 10, delayLowCut: 300, delayDuck: 40 }],
    ['Ambiente modulado', 'Largo, con chorus en las repeticiones', { delayType: 3, delayMs: 650, delayFb: 50, delayMix: 30, delayTone: 5, delayMod: 40, delayLowCut: 300, delayDuck: 30 }],
    ['Repeticiones infinitas', 'Se acumulan casi sin fin', { delayType: 0, delayMs: 550, delayFb: 82, delayMix: 30, delayTone: 3.5, delayMod: 30, delayLowCut: 250 }],
    ['Doble', 'Repetición muy corta que engorda la nota', { delayType: 2, delayMs: 60, delayFb: 0, delayMix: 35, delayTone: 7, delayMod: 15, delayLowCut: 150 }],
    ['Digital de estadio', 'Largo y brillante para solos', { delayType: 2, delayMs: 700, delayFb: 40, delayMix: 25, delayTone: 9, delayMod: 5, delayLowCut: 300, delayDuck: 50 }],
    ['Analógico de solo', 'Repeticiones que acompañan sin tapar', { delayType: 1, delayMs: 360, delayFb: 30, delayMix: 20, delayTone: 2.8, delayMod: 20, delayLowCut: 200, delayDuck: 45 }],
    ['Modulado suave', 'Un poco de chorus en las repeticiones', { delayType: 3, delayMs: 420, delayFb: 30, delayMix: 22, delayTone: 5, delayMod: 25, delayLowCut: 200 }],
    ['Reverso', 'Cada frase vuelve al revés', { delayType: 4, delayMs: 600, delayFb: 25, delayMix: 45, delayTone: 6, delayMod: 0, delayLowCut: 200 }],
    ['Reverso ambiental', 'Largo, para pads y ambientes', { delayType: 4, delayMs: 1000, delayFb: 50, delayMix: 40, delayTone: 5, delayMod: 0, delayLowCut: 300 }],
    ['Lo-fi', 'Como una radio vieja', { delayType: 5, delayMs: 420, delayFb: 40, delayMix: 30, delayTone: 2.2, delayMod: 30, delayLowCut: 400 }],
    ['Lo-fi roto', 'Granuloso y con mucho vaivén', { delayType: 5, delayMs: 300, delayFb: 55, delayMix: 35, delayTone: 2, delayMod: 70, delayRate: 1.2, delayLowCut: 500 }],
  ],
  reverb: [
    ['Sala pequeña', 'Un poco de aire, muy natural', { reverbType: 1, reverbDecay: 0.8, reverbMix: 20, reverbPre: 5, reverbTone: 6, reverbShimmer: 0 }],
    ['Sala grande', 'Como tocar en un local', { reverbType: 1, reverbDecay: 1.8, reverbMix: 25, reverbPre: 15, reverbTone: 6, reverbShimmer: 0 }],
    ['Hall', 'Amplia y suave', { reverbType: 0, reverbDecay: 2.8, reverbMix: 25, reverbPre: 20, reverbTone: 6, reverbShimmer: 0 }],
    ['Hall largo', 'Ambientes y pads', { reverbType: 0, reverbDecay: 6.5, reverbMix: 35, reverbPre: 40, reverbTone: 6.5, reverbMod: 45, reverbShimmer: 0 }],
    ['Plate brillante', 'Densa y clara, de estudio', { reverbType: 2, reverbDecay: 2, reverbMix: 22, reverbPre: 10, reverbTone: 8, reverbShimmer: 0 }],
    ['Plate oscura', 'Densa y cálida', { reverbType: 2, reverbDecay: 2.6, reverbMix: 25, reverbPre: 15, reverbTone: 4, reverbShimmer: 0 }],
    ['Muelle de ampli', 'La de los combos clásicos', { reverbType: 3, reverbDecay: 2, reverbMix: 25, reverbPre: 0, reverbTone: 5, reverbShimmer: 0 }],
    ['Muelle surf', 'Mucho muelle, para surf', { reverbType: 3, reverbDecay: 3, reverbMix: 45, reverbPre: 0, reverbTone: 6, reverbShimmer: 0 }],
    ['Shimmer', 'Cola una octava arriba', { reverbType: 0, reverbDecay: 7, reverbMix: 35, reverbPre: 40, reverbTone: 7, reverbMod: 45, reverbShimmer: 40 }],
    ['Catedral', 'Enorme, para notas largas', { reverbType: 0, reverbDecay: 11, reverbMix: 40, reverbPre: 60, reverbTone: 5.5, reverbMod: 40, reverbShimmer: 0 }],
    ['Habitación', 'Muy corta, casi no se nota', { reverbType: 1, reverbDecay: 0.5, reverbMix: 18, reverbPre: 0, reverbTone: 7, reverbShimmer: 0 }],
    ['Plate de voz', 'La clásica de estudio, larga', { reverbType: 2, reverbDecay: 3.5, reverbMix: 28, reverbPre: 30, reverbTone: 6.5, reverbShimmer: 0 }],
    ['Muelle profundo', 'Mucho muelle con cola larga', { reverbType: 3, reverbDecay: 4, reverbMix: 35, reverbPre: 0, reverbTone: 4.5, reverbShimmer: 0 }],
    ['Gated 80s', 'Cola grande cortada en seco', { reverbType: 4, reverbDecay: 3, reverbMix: 35, reverbPre: 5, reverbTone: 7, reverbShimmer: 0 }],
    ['Gated corta', 'Un golpe de sala que se corta rápido', { reverbType: 4, reverbDecay: 1.5, reverbMix: 30, reverbPre: 0, reverbTone: 6, reverbShimmer: 0 }],
    ['Ambiente', 'La cola crece poco a poco, como un pad', { reverbType: 5, reverbDecay: 6, reverbMix: 35, reverbPre: 20, reverbTone: 6, reverbMod: 50, reverbShimmer: 0 }],
    ['Ambiente infinito', 'Nubes larguísimas para notas sueltas', { reverbType: 5, reverbDecay: 12, reverbMix: 45, reverbPre: 40, reverbTone: 5, reverbMod: 60, reverbShimmer: 0 }],
    ['Ambiente con shimmer', 'Nube con una octava arriba', { reverbType: 5, reverbDecay: 9, reverbMix: 40, reverbPre: 30, reverbTone: 7, reverbMod: 50, reverbShimmer: 35 }],
  ],
};
const FX_TYPE_KEY = { mod: 'modType', delay: 'delayType', reverb: 'reverbType' };
const FX_TABS = Object.keys(FX_PRESETS);
const fxPresetOn = (tab, p) => S.p[tab + 'On'] && Object.entries(p).every(([k, v]) => S.p[k] === v);
function applyFxPreset(tab, i) {
  const [name, , p] = FX_PRESETS[tab][i]; if (S.mode !== 'laptop') setMode('laptop');
  Object.assign(S.p, p, { [tab + 'On']: true }); if (tab === 'mod') S.p.noMod = false; saveP(); send({ cmd: 'set', ...p, [tab + 'On']: true });
  if (tab === 'mod' && !S.order.includes('mod')) { S.order = [...S.order, 'mod']; saveScenes(); send({ cmd: 'set', order: S.order }); }
  S.sel = tab; paintChain(); renderDetail(); paintLib();
  toast(`${name} → ${BLOCKS.find((b) => b.id === tab).name} · ${sceneLabel(S.sc.active)}`);
}
// Pestaña de la biblioteca que corresponde a un bloque de la cadena.
const tabOfBlock = (id) => (isPedal(id) ? 'pedal' : id === 'amp' ? 'amp' : id === 'cab' ? 'ir' : FX_TABS.includes(id) ? id : null);

// Bloques que se pueden reordenar (la entrada va siempre primero).
// Hasta 3 pedales NAM («pedal», «pedal2», «pedal3»); el ampli, el gabinete y el EQ están siempre.
export const PEDALS = ['pedal', 'pedal2', 'pedal3'];
const NAM_SLOTS = [...PEDALS, 'amp'];
const isPedal = (id) => PEDALS.includes(id);
export const MOVABLE = [...PEDALS, 'amp', 'cab', 'eq', 'mod'];
// Escenas de antes del bloque Mod: se añade al final de su cadena.
const withMod = (o) => (Array.isArray(o) && !o.includes('mod') ? [...o, 'mod'] : o);
const validOrder = (o) => Array.isArray(o) && new Set(o).size === o.length && o.every((id) => MOVABLE.includes(id)) && ['amp', 'cab', 'eq'].every((id) => o.includes(id));
const catOf = (id) => CAT[isPedal(id) ? 'pedal' : id];
// Rangos de cada ajuste (para la ventana y para lo que llega del móvil).
export const LT_RANGES = {
  input: [-24, 24], gate: [-96, -20], gateHold: [0, 1000], gateRelease: [10, 1000], gateRange: [-90, -6],
  compSustain: [0, 100], compAttack: [1, 50], compLevel: [-12, 12], compBlend: [0, 100], lowCut: [20, 300], highCut: [3000, 16000],
  pedalDrive: [-12, 18], pedal2Drive: [-12, 18], pedal3Drive: [-12, 18], pedalTone: [-12, 12], pedal2Tone: [-12, 12], pedal3Tone: [-12, 12],
  ampDrive: [-12, 18], ampBass: [-12, 12], ampMid: [-12, 12], ampTreble: [-12, 12], ampPresence: [-12, 12], cabLevel: [-12, 12],
  lowMid: [-12, 12], highMid: [-12, 12], air: [-12, 12], delayLowCut: [20, 800], delayDuck: [0, 100], delayRate: [0.1, 5], modRate: [0.1, 10], modDepth: [0, 100], modMix: [0, 100], modFb: [0, 90], modType: [0, 8], delayType: [0, 5], reverbType: [0, 5], reverbLowCut: [20, 800], reverbDuck: [0, 100], reverbMod: [0, 100], reverbShimmer: [0, 100], pedalMix: [0, 100], pedal2Mix: [0, 100], pedal3Mix: [0, 100], volume: [-40, 6], bass: [-12, 12], mid: [-12, 12], treble: [-12, 12], presence: [-12, 12], pedalLevel: [-12, 12], pedal2Level: [-12, 12], pedal3Level: [-12, 12], ampLevel: [-12, 12],
  delayMs: [60, 1200], delayFb: [0, 90], delayMix: [0, 100], delayTone: [1.5, 10], delayMod: [0, 100],
  reverbDecay: [0.5, 12], reverbMix: [0, 100], reverbPre: [0, 100], reverbTone: [1.5, 12],
};
const LT_BOOLS = ['compOn', 'gateOn', 'pedalOn', 'pedal2On', 'pedal3On', 'ampOn', 'cabOn', 'modOn', 'delayOn', 'reverbOn'];

// ── Escenas ──────────────────────────────────────────────────────────────
// 3 escenas; cada una es un sonido completo (modelos, IR, ajustes y orden). Los footswitches
// A, B y C de la pedalera cambian a la escena 1, 2 y 3. Los modelos e IR viven como archivos
// en la biblioteca de CubeRig y el motor los tiene todos cargados: el cambio es instantáneo.
export const SCENE_N = 3;      // escenas por banco (una por footswitch)
const MAX_BANKS = 20;
const FS_LETTERS = ['A', 'B', 'C'];
// Qué hace cada footswitch en modo portátil (pedalera en LIVE). Lo elige el usuario en el panel de los pies.
const FS_ACTIONS = [['scene0', 'Escena A'], ['scene1', 'Escena B'], ['scene2', 'Escena C'], ['sceneNext', 'Escena siguiente'], ['scenePrev', 'Escena anterior'], ['bankNext', 'Banco siguiente'], ['bankPrev', 'Banco anterior'], ['tuner', 'Afinador'], ['none', 'Nada']];
// «re»: qué hace repisar el pie de la escena que ya suena.
const FS_RE_DEFAULT = { A: 'bankPrev', B: 'bankNext', C: 'tuner' };
const FS_DEFAULT = { A: 'scene0', B: 'scene1', C: 'scene2' };
const fsSaved = ld('cuberig.fsmap', {});
const fsMap = { ...FS_DEFAULT, ...fsSaved, re: { ...FS_RE_DEFAULT, ...(fsSaved.re || {}) } };
delete fsMap.repress;
const DEF_P = { input: 0, gate: -62, gateOn: true, gateHold: 150, gateRelease: 150, gateRange: -80,
  compOn: false, compSustain: 40, compAttack: 10, compLevel: 0, compBlend: 70, lowCut: 70, highCut: 9500,
  pedalDrive: 0, pedal2Drive: 0, pedal3Drive: 0, pedalTone: 0, pedal2Tone: 0, pedal3Tone: 0,
  ampDrive: 0, ampBass: 0, ampMid: 0, ampTreble: 0, ampPresence: 0, cabLevel: 0, lowMid: 0, highMid: 0, air: 0,
  delayLowCut: 150, delayDuck: 0, delayRate: 0.55, reverbLowCut: 200, reverbDuck: 0, reverbMod: 30, reverbShimmer: 0, pedalMix: 100, pedal2Mix: 100, pedal3Mix: 100, pedalOn: true, ampOn: true, cabOn: true, bass: 0, mid: 0, treble: 0, presence: 0, volume: -6, pedalLevel: 0, ampLevel: 0, pedal2On: true, pedal3On: true, pedal2Level: 0, pedal3Level: 0,
  delayOn: false, delayMs: 380, delayFb: 30, delayMix: 25, delayTone: 4.5, delayMod: 20, delaySub: 0.75,
  reverbOn: false, reverbDecay: 2.5, reverbMix: 25, reverbPre: 20, reverbTone: 6,
  modOn: false, modType: 0, modRate: 0.8, modDepth: 45, modMix: 50, modFb: 0, delayType: 0, reverbType: 0 };
const clone = (o) => JSON.parse(JSON.stringify(o));
// Volumen master: uno para todas las escenas (no se guarda en cada escena).
let master = ld('cuberig.lt.master', 0);
function setMaster(v) { master = v; sv('cuberig.lt.master', v); send({ cmd: 'set', master: v }); }
let inTrim = ld('cuberig.lt.intrim', 0);
function setInTrim(v) { inTrim = v; sv('cuberig.lt.intrim', v); send({ cmd: 'set', input: S.p.input }); }
function loadScenes() {
  const sc = ld('cuberig.lt.scenes', null);
  if (sc && Array.isArray(sc.list) && sc.list.length >= SCENE_N && sc.list.length % SCENE_N === 0) {
    sc.list.forEach((x) => { x.p = { ...DEF_P, ...x.p }; if (!x.p.noMod) x.order = withMod(x.order); if (!validOrder(x.order)) x.order = [...MOVABLE]; });
    sc.active = Math.min(sc.list.length - 1, Math.max(0, sc.active | 0));
    // Cada banco tiene su Escena 1, 2 y 3 (antes se numeraban seguidas: 4, 5, 6…).
    sc.list.forEach((x, i) => { if (/^Escena \d+$/.test(x.name)) x.name = `Escena ${(i % SCENE_N) + 1}`; });
    return sc;
  }
  // Primera vez: lo que había (un solo sonido) pasa a ser la escena 1 y se copia en las otras dos.
  const o = ld('cuberig.lt.order', null);
  const c = ld('cuberig.lt.cab', null);
  const base = { p: { ...DEF_P, ...ld('cuberig.lt.params', {}) }, order: validOrder(o) ? withMod(o) : [...MOVABLE], amp: ld('cuberig.lt.amp', null), pedal: ld('cuberig.lt.pedal', null), cab: c ? { name: c.name, ms: c.ms } : null };
  return { active: 0, list: ['Escena 1', 'Escena 2', 'Escena 3'].map((name) => ({ name, ...clone(base) })), needsMigration: true };
}

const S = {
  sc: loadScenes(),
  mode: ld('cuberig.mode', 'pedal'),
  sel: 'amp',
  running: false,
  starting: false,
  started: null,          // datos del arranque (periodos, latencia estimada)
  measuredMs: ld('cuberig.lt.measured', null),
  devices: { capture: [], playback: [] },
  cfg: ld('cuberig.lt.cfg', { in: '', out: '', profile: 'min' }),
  meter: { in: -120, out: -120, gate: false, cpu: 0 },
  engineOk: !!E,
  loopbackWas: null,
  busy: '',
};
// p, order, amp, pedal y cab son siempre los de la escena que suena.
const cur = () => S.sc.list[S.sc.active];
// Bancos: grupos de 3 escenas (A, B, C). La escena i es la letra i % 3 del banco i / 3.
const banks = () => S.sc.list.length / SCENE_N;
const bankOf = (i) => Math.floor(i / SCENE_N);
// Cada banco tiene su color (pestaña del banco, escena activa y aviso): se nota de un vistazo en cuál estás.
const BANK_C = ['#5fd3c7', '#f0b24a', '#a98bff', '#ff8f7a', '#6cb8ff', '#a3e36b'];
const bankColor = (b) => BANK_C[b % BANK_C.length];
const sceneLabel = (i) => `Banco ${bankOf(i) + 1} · Escena ${(i % SCENE_N) + 1}`;
// Nombre propio de la escena (si se lo pusiste); las de fábrica se llaman «Escena 1/2/3».
const isDefaultName = (n) => /^Escena \d+$/.test(n);
for (const k of ['p', 'order', 'amp', 'pedal', 'pedal2', 'pedal3', 'cab']) Object.defineProperty(S, k, { get: () => cur()[k], set: (v) => { cur()[k] = v; } });
const irSamples = new Map();   // clave de IR → muestras (para dibujar la curva)
const saveScenes = () => { const { needsMigration, ...rest } = S.sc; sv('cuberig.lt.scenes', rest); };
const saveP = saveScenes;

// Una vez (0.5.2): clean que rompían y ambiente que ensuciaba. Solo toca lo que sigue como venía de fábrica.
async function cleanFix() {
  if (ld('cuberig.clean.v1', false) || !E?.libList) return;
  const cleans = new Set(['AC30 clean', 'Mark V clean', 'Moderno clean', 'Boutique clean', 'Matchless clean', 'HC30 clean']);
  const leads = new Set(['Lead ambiente', 'AC30 lead', 'Mark V lead', 'Moderno lead', 'Boutique lead', 'Matchless lead', 'Lightning lead']);
  let dc30 = null;
  try {
    const it = (await E.libList()).find((x) => x.kind === 'nam' && x.name.toLowerCase() === 'match dc-30 clean bri');
    const meta = it && namMeta(await E.libGet('nam', it.key)); if (meta) dc30 = { name: it.name, meta, key: it.key };
  } catch (_) {}
  for (const x of S.sc.list) {
    const p = x.p;
    if (cleans.has(x.name) || x.name === 'Clean ambiente') {
      if (p.delayMix === 18 && p.reverbMix === 30 && p.reverbDecay === 4) Object.assign(p, { delayMix: 12, reverbMix: 20, reverbDecay: 3 });
      if (p.compSustain === 45) p.compSustain = 25;
    }
    if (cleans.has(x.name) && (p.input || 0) === 0) {
      p.input = CLEAN_PAD.input; p.ampLevel = Math.min(12, (p.ampLevel || 0) + CLEAN_PAD.ampLevel);
      if (Number.isFinite(p.gate)) p.gate += CLEAN_PAD.input;   // la puerta mira después de la entrada
      if (x.name === 'AC30 clean' && dc30 && /^ac30/i.test(x.amp?.name || '')) x.amp = dc30;
    }
    if (leads.has(x.name) && p.delayMix === 30 && p.delayFb === 40 && p.reverbMix === 38 && p.reverbDecay === 6.5)
      Object.assign(p, { delayMix: 22, delayFb: 30, reverbMix: 26, reverbDecay: 4.5, reverbShimmer: Math.min(p.reverbShimmer ?? 10, 10) });
  }
  sv('cuberig.clean.v1', true); saveScenes();
}
// Pasa a la biblioteca lo que estaba guardado dentro de la app (versiones anteriores).
async function migrate() {
  await cleanFix();
  if (!S.sc.needsMigration || !E?.libPut) return;
  for (const slot of ['amp', 'pedal']) {
    const t = localStorage.getItem('cuberig.lt.' + slot + '.nam');
    if (!t) { S.sc.list.forEach((x) => { if (x[slot] && !x[slot].key) x[slot] = null; }); continue; }
    const key = await E.libPut('nam', t);
    S.sc.list.forEach((x) => { if (x[slot]) x[slot].key = key; });
  }
  const c = ld('cuberig.lt.cab', null);
  if (c?.b64) { const key = await E.libPut('ir', c.b64); S.sc.list.forEach((x) => { if (x.cab) x.cab.key = key; }); }
  else S.sc.list.forEach((x) => { x.cab = null; });
  delete S.sc.needsMigration; saveScenes();
  for (const k of ['cuberig.lt.amp.nam', 'cuberig.lt.pedal.nam', 'cuberig.lt.cab']) localStorage.removeItem(k);
}

// ── Motor ────────────────────────────────────────────────────────────────
// La «ganancia de la pedalera» (global) se suma a la entrada de cada escena: compensa bajar la perilla Volume
// de la Cube Baby, que baja su sonido propio y también lo que manda al PC.
const send = (m) => E?.send(m && m.cmd === 'set' && 'input' in m ? { ...m, input: m.input + inTrim } : m);
let pending = 0;   // modelos/IR que el motor está cargando; la escena se aplica cuando acaba
function usedKeys() {
  const nam = new Map(), ir = new Map();
  for (const x of S.sc.list) {
    for (const slot of NAM_SLOTS) if (x[slot]?.key && !nam.has(x[slot].key)) nam.set(x[slot].key, { slot, name: x[slot].name });
    if (x.cab?.key) ir.set(x.cab.key, { name: x.cab.name });
  }
  return { nam, ir };
}
// Carga en el motor todo lo que usan las 3 escenas (sin que suene) y luego pone la escena activa.
async function pushAll() {
  await migrate();
  const { nam, ir } = usedKeys();
  pending = nam.size + ir.size;
  for (const [key, v] of nam) E.loadKey('nam', v.slot, key, v.name, true);
  for (const [key, v] of ir) E.loadKey('ir', null, key, v.name, true);
  if (!pending) applyScene();
}
// Modelos, IR y orden van juntos en «use»: el motor los cambia a la vez dentro de un fundido de
// unos milisegundos (sin chasquidos). Niveles y encendidos llegan después y se suavizan solos.
function applyScene() {
  const k = (slot) => (S.order.includes(slot) && S[slot]?.key) || null;
  send({ cmd: 'use', pedal: k('pedal'), pedal2: k('pedal2'), pedal3: k('pedal3'), amp: S.amp?.key || null, cab: S.cab?.key || null, order: S.order });
  send({ cmd: 'set', ...S.p, master });
}
// Libera del motor lo que ya no usa ninguna escena.
// Lo que usan las escenas queda apuntado en la biblioteca (para elegirlo desde «Biblioteca…»).
function noteLibrary() {
  if (!E?.libNote) return;
  const items = [];
  for (const x of S.sc.list) { for (const slot of NAM_SLOTS) if (x[slot]?.key) items.push({ kind: 'nam', key: x[slot].key, name: x[slot].name }); if (x.cab?.key) items.push({ kind: 'ir', key: x.cab.key, name: x.cab.name }); }
  E.libNote(items);
}
setTimeout(noteLibrary, 3000);
function prune() { const { nam, ir } = usedKeys(); send({ cmd: 'keep', nam: [...nam.keys()], ir: [...ir.keys()] }); }

export function setScene(i, why) {
  if (!(Number.isInteger(i) && i >= 0 && i < S.sc.list.length)) return;
  const changed = i !== S.sc.active;
  S.sc.active = i;
  applyScene();                                   // primero el sonido
  if (changed || why === 'footswitch' || why === 'bank') showScene(why);
  // Lo demás (guardar y repintar) en el siguiente fotograma: varias pisadas seguidas se agrupan.
  if (!sceneFrame) sceneFrame = requestAnimationFrame(() => { sceneFrame = 0; saveScenes(); if (S.mode === 'laptop') { paintScenes(); paintChain(); renderDetail(); } paintLib(); });
}
let sceneFrame = 0;
// Footswitch k: cambia a esa letra del banco actual; si ya suena, pasa al banco siguiente (y del último al primero).
export function footswitch(k) {
  const a = S.sc.active, b = bankOf(a);
  if (k === a % SCENE_N && banks() > 1) setScene(((b + 1) % banks()) * SCENE_N + k, 'bank');
  else setScene(b * SCENE_N + k, 'footswitch');
}
function goBank(d) { const n = banks(); setScene((((bankOf(S.sc.active) + d) % n + n) % n) * SCENE_N + (S.sc.active % SCENE_N), 'bank'); }
function addBank() {
  if (banks() >= MAX_BANKS) { toast(`Como mucho ${MAX_BANKS} bancos`, true); return; }
  // El banco nuevo empieza como copia del actual, para retocarlo en lugar de empezar de cero.
  const b = bankOf(S.sc.active), n = S.sc.list.length;
  const add = S.sc.list.slice(b * SCENE_N, b * SCENE_N + SCENE_N).map((x, j) => ({ ...clone(x), name: isDefaultName(x.name) ? `Escena ${j + 1}` : x.name }));
  S.sc.list.push(...add);
  setScene(n + (S.sc.active % SCENE_N), 'bank');
  toast(`Banco ${banks()} creado (copia del banco ${b + 1})`);
}
// Banco Worship: clean con ambiente, lead con mucho delay y reverb, y overdrive, con lo que haya en la biblioteca.
const WORSHIP = [
  { name: 'Clean ambiente', amp: ['twin reverb · normal brillante', 'twin reverb', 'magnatone 59 · canal 1', 'deluxe-a2'], pedal: null, cab: ['twin reverb 2x12', 'us deluxe', 'deluxe reverb'],
    p: { gate: -70, gateHold: 150, gateRelease: 200, gateRange: -70, compOn: true, compSustain: 25, compAttack: 15, compBlend: 60, compLevel: 0, lowCut: 100, highCut: 13000, cabLevel: 0,
      bass: 0, lowMid: -2, mid: 0, highMid: 1, treble: -3, presence: -1, air: 1.5, volume: -7,
      delayOn: true, delayMs: 450, delayFb: 25, delayMix: 12, delayTone: 6, delayMod: 25, delayRate: 0.6, delayLowCut: 250, delayDuck: 30, delaySub: 0.75,
      reverbOn: true, reverbDecay: 3, reverbMix: 20, reverbPre: 30, reverbTone: 8, reverbLowCut: 300, reverbDuck: 20 } },
  { name: 'Lead ambiente', amp: ['magnatone 59 · canal 2 brillante', 'magnatone', 'twin reverb'], pedal: ['ep boost', 'ts mini · boost', 'ts9'], cab: ['a30 64', 'us deluxe'],
    p: { gate: -66, gateHold: 150, gateRelease: 200, gateRange: -75, compOn: true, compSustain: 30, compAttack: 20, compBlend: 45, compLevel: 0, lowCut: 90, highCut: 12500, cabLevel: 0,
      bass: 1, lowMid: 0, mid: 0, highMid: 2, treble: 0, presence: 2, air: 3, volume: -8, pedalLevel: 0,
      delayOn: true, delayMs: 450, delayFb: 30, delayMix: 22, delayTone: 5.5, delayMod: 30, delayRate: 0.5, delayLowCut: 300, delayDuck: 45, delaySub: 0.75,
      reverbOn: true, reverbDecay: 4.5, reverbMix: 26, reverbPre: 45, reverbTone: 7, reverbLowCut: 350, reverbDuck: 30, reverbMod: 45, reverbShimmer: 10 } },
  { name: 'Overdrive', amp: ['jcm900 · canal a g6', 'jcm900', 'jcm2000 crunch', 'jcm'], pedal: ['ep boost', 'ts mini · boost', 'ts9'], cab: ['uk v30', 'v30', 'brit 67'],
    p: { gate: -62, gateHold: 100, gateRelease: 120, gateRange: -80, compOn: false, lowCut: 90, highCut: 11500, cabLevel: 0,
      bass: 1.5, lowMid: 0, mid: 1.5, highMid: 1, treble: 0, presence: 1, air: 2, volume: -4.5, pedalLevel: 0,
      delayOn: true, delayMs: 450, delayFb: 18, delayMix: 12, delayTone: 4.5, delayMod: 15, delayRate: 0.5, delayLowCut: 300, delayDuck: 40, delaySub: 0.75,
      reverbOn: true, reverbDecay: 2.2, reverbMix: 16, reverbPre: 15, reverbTone: 6, reverbLowCut: 350, reverbDuck: 20 } },
];
// Las capturas «clean» (salvo el Twin) están al borde de romper: con −12 dB de entrada y +8 dB de nivel del ampli
// quedan limpias (medido con un seno: Matchless de −22 a −28 dB de distorsión tocando fuerte, de −28 a −50 suave).
const CLEAN_PAD = { input: -12, ampLevel: 8 };
// Bancos de sonido: cada uno con un limpio, un lead con ambiente y un crunch, afinados con el analizador
// (graves contenidos, brillo en 2–4 kHz y volúmenes igualados: el lead sale unos 2,5 dB por encima).
const SOUND_BANKS = [
  { id: 'worship', title: 'Worship', desc: 'Twin y JCM900', scenes: WORSHIP },
  { id: 'ac30', title: 'AC30 brillante', desc: 'chime británico', scenes: [
    // Ninguna captura de AC30 es limpia (todas saturan): el DC-30 limpio es la misma escuela (clase A, chime).
    { name: 'AC30 clean', amp: ['match dc-30 clean bri', 'twin reverb · vibrato brillante'], pedal: null, cab: ['ac30 2x12'], p: { ...WORSHIP[0].p, ...CLEAN_PAD, treble: -1, presence: 2, air: 3, highMid: 0, volume: -7.5, lowMid: -3 } },
    { name: 'AC30 lead', amp: ['ac30 · top boost'], pedal: ['klon + bb · poco gain'], cab: ['ac30 2x12 · b'], p: { ...WORSHIP[1].p, presence: 6, treble: 2, air: 5, highMid: 1, lowMid: -2, volume: -8.3 } },
    { name: 'AC30 crunch', amp: ['ac30 · empujado'], pedal: ['ts mini · boost brillante'], cab: ['dc30 2x12'], p: { ...WORSHIP[2].p, volume: -4 } },
  ] },
  { id: 'markv', title: 'Mark V', desc: 'limpio de estudio', scenes: [
    { name: 'Mark V clean', amp: ['mark v · clean'], pedal: null, cab: ['mesa · c414'], p: { ...WORSHIP[0].p, ...CLEAN_PAD, treble: -7, presence: -6, highMid: -3, air: -2, bass: 2, lowCut: 80, volume: -1.8, lowMid: -4 } },
    { name: 'Mark V lead', amp: ['mark v · edge al romper'], pedal: ['ep boost'], cab: ['cali 90s · v30'], p: { ...WORSHIP[1].p, bass: 6, lowMid: 4, lowCut: 80, volume: -6.5 } },
    { name: 'Mark V crunch', amp: ['mark v · crunch al romper'], pedal: ['ts mini · boost'], cab: ['os 4x12 · 57'], p: { ...WORSHIP[2].p, bass: 5, lowMid: 4, lowCut: 80, volume: -7 } },
  ] },
  { id: 'moderno', title: 'Moderno', desc: 'Shirley y King Kong', scenes: [
    { name: 'Moderno clean', amp: ['king kong · canal 1 (60s)'], pedal: null, cab: ['212 bognar'], p: { ...WORSHIP[0].p, ...CLEAN_PAD, lowMid: -5, air: 3, presence: 1, volume: -11.3 } },
    { name: 'Moderno lead', amp: ['dirty shirley mini · klon'], pedal: ['ep boost · brillante'], cab: ['friedman 4x12'], p: { ...WORSHIP[1].p, mid: 2, presence: 6, treble: 2, highMid: 3, volume: -9 } },
    { name: 'Moderno crunch', amp: ['dirty shirley · crunch tight'], pedal: ['precision drive'], cab: ['friedman 4x12'], p: { ...WORSHIP[2].p, bass: -1, lowCut: 110, presence: 3, volume: -5 } },
  ] },
  { id: 'boutique', title: 'Boutique', desc: 'Magnatone y MIG50', scenes: [
    { name: 'Boutique clean', amp: ['magnatone 59 · canal 1 brillante'], pedal: null, cab: ['dc30 negro 2x12'], p: { ...WORSHIP[0].p, ...CLEAN_PAD, treble: -1, presence: 1, air: 3, volume: -11.4 } },
    { name: 'Boutique lead', amp: ['mig50 + sparkle drive'], pedal: ['ep boost'], cab: ['matchless 4x12'], p: { ...WORSHIP[1].p, bass: -1, lowCut: 110, presence: 4, highMid: 3, volume: -6 } },
    { name: 'Boutique crunch', amp: ['badlander · crunch'], pedal: ['plumes · modo 1'], cab: ['mesa ex 4x12'], p: { ...WORSHIP[2].p, presence: 6, highMid: 3, treble: 4, volume: -9.2 } },
  ] },
  { id: 'matchless', title: 'Matchless', desc: 'Superchief y DC30', scenes: [
    { name: 'Matchless clean', amp: ['superchief120 clean'], pedal: null, cab: ['dc30 2x12', 'matchless 4x12'], p: { ...WORSHIP[0].p, ...CLEAN_PAD, treble: 2, presence: 5, air: 3, highMid: 2, lowMid: 0, volume: -11.8 } },
    { name: 'Matchless lead', amp: ['dc30 ch2 brt cut2 vol 35', 'dc30 ch2 brt'], pedal: ['ep boost'], cab: ['matchless 4x12'], p: { ...WORSHIP[1].p, highMid: 4, presence: 7, treble: 3, air: 4, lowMid: -5, volume: -9.5 } },
    { name: 'Matchless crunch', amp: ['superchief120 crunch #1', 'superchief120'], pedal: null, cab: ['matchless 4x12'], p: { ...WORSHIP[2].p, highMid: 3, presence: 6, treble: 2, air: 3, volume: -9 } },
  ] },
  { id: 'matchcombo', title: 'Matchless combo', desc: 'HC30, Lightning y DC30', scenes: [
    { name: 'HC30 clean', amp: ['matchless hc30 - clean', 'cf mtch clubman 35 clean 1'], pedal: null, cab: false, p: { ...WORSHIP[0].p, ...CLEAN_PAD, lowMid: -7, bass: -2, volume: -3.3 } },
    { name: 'Lightning lead', amp: ['bmr - matchless lightning 15 altrock 1 nopedal', 'lightning 15'], pedal: ['klon + bb · poco gain'], cab: ['dc30 2x12'], p: { ...WORSHIP[1].p, lowMid: -8, bass: -2, lowCut: 120, presence: 4, treble: 3, air: 6, volume: -9 } },
    { name: 'DC30 crunch', amp: ['dc30 ch2 fat cut2 vol 50', 'dc30 ch2 fat'], pedal: ['ts mini · boost brillante'], cab: ['matchless 4x12'], p: { ...WORSHIP[2].p, highMid: 3, presence: 6, treble: 2, volume: -9.5 } },
  ] },
];
const CAB_PICK = ['dauntless', '2x12', '1x12', 'v30', 'greenback', 'blue'];
// Crea (o renueva, si ya existe con los mismos nombres) un banco de sonido con lo que haya en la biblioteca.
// quiet: sin avisos (para la creación automática, que da un solo aviso al final).
async function addSoundBank(def, { auto = false, quiet = false, lib = null } = {}) {
  if (!E?.libList) return false;
  lib = lib || await E.libList();
  const say = (t, bad) => { if (!quiet) toast(t, bad); };
  const find = (kind, words) => {
    if (!words) return null;
    for (const w of words) { const x = lib.find((it) => it.kind === kind && it.name.toLowerCase() === w); if (x) return x; }
    for (const w of words) { const x = lib.find((it) => it.kind === kind && it.name.toLowerCase().includes(w)); if (x) return x; }
    return null;
  };
  const nam = async (it) => { if (!it) return null; const text = await E.libGet('nam', it.key); const meta = text && namMeta(text); return meta ? { name: it.name, meta, key: it.key } : null; };
  const ir = async (words) => {
    const it = find('ir', words) || find('ir', CAB_PICK) || lib.find((x) => x.kind === 'ir'); if (!it) return null;
    const b64 = await E.libGet('ir', it.key); if (!b64) return null;
    const smp = base64ToFloats(b64); irSamples.set(it.key, smp); return { name: it.name, ms: smp.length / 48, key: it.key };
  };
  if (!auto && def.id !== 'worship' && !find('nam', def.scenes[0].amp)) { say(`El banco ${def.title} necesita sus modelos (${def.desc}) en la biblioteca: descárgalos desde TONE3000`, true); return false; }
  const scenes = [];
  for (const w of def.scenes) {
    const amp = await nam(find('nam', w.amp) || find('nam', def.scenes[0].amp) || find('nam', WORSHIP[0].amp));
    if (!amp) { if (!auto) say(`Para el banco ${def.title} hace falta al menos un ampli NAM en la biblioteca`, true); return false; }
    // cab: false = el modelo ya trae gabinete («Ampli con gabinete»): el Cab queda apagado.
    const pedal = await nam(find('nam', w.pedal)), cab = w.cab === false ? null : await ir(w.cab);
    scenes.push({ name: w.name, p: { ...DEF_P, ...w.p, pedalOn: !!pedal, cabOn: !!cab }, order: [...MOVABLE], amp, pedal, pedal2: null, pedal3: null, cab });
  }
  const names = def.scenes.map((w) => w.name);
  let at = -1;
  for (let b = 0; b < banks(); b++) if (names.every((n, j) => S.sc.list[b * SCENE_N + j]?.name === n)) { at = b * SCENE_N; break; }
  // Si ya existe: la creación automática lo renueva (conservando la puerta medida); a mano se va a él.
  if (at >= 0) {
    if (!auto) { setScene(at, 'bank'); say(`El banco ${def.title} ya está en el banco ${bankOf(at) + 1}`); return true; }
    scenes.forEach((x, j) => { const old = S.sc.list[at + j].p; x.p.gate = old.gate; x.p.gateOn = old.gateOn; });
    S.sc.list.splice(at, SCENE_N, ...scenes);
  } else {
    // Si solo hay un banco y está vacío (sin modelos), ocupa su lugar; si no, va en un banco nuevo.
    const empty = banks() === 1 && S.sc.list.every((x) => !NAM_SLOTS.some((k) => x[k]?.key) && !x.cab?.key);
    if (!empty && banks() >= MAX_BANKS) { say(`Como mucho ${MAX_BANKS} bancos`, true); return false; }
    // La puerta medida con «Medir ruido» se mantiene en el banco nuevo.
    const g = S.sc.list[0]?.p; if (g && !empty) scenes.forEach((x) => { x.p.gate = g.gate; x.p.gateOn = g.gateOn; });
    at = empty ? 0 : S.sc.list.length;
    S.sc.list.splice(at, empty ? SCENE_N : 0, ...scenes);
  }
  S.sc.active = -1;
  setScene(at, 'bank');
  pushAll(); prune(); noteLibrary();
  say(`Banco ${bankOf(at) + 1}: ${def.title} · A ${names[0]} · B ${names[1]} · C ${names[2]}`);
  return true;
}
const addWorshipBank = (auto = false) => addSoundBank(SOUND_BANKS[0], { auto });
// Una sola vez: añade los bancos de sonido que falten (el Worship se renueva si cambió su afinación).
async function autoSoundBanks() {
  if (!E?.libList) return;
  const lib = await E.libList(); const made = [];
  if (!ld('cuberig.worship.lt3', false) && await addSoundBank(SOUND_BANKS[0], { auto: true, quiet: true, lib })) { sv('cuberig.worship.lt3', true); made.push(SOUND_BANKS[0].title); }
  // Cada banco se crea una sola vez (aunque luego lo borres), y solo si su ampli principal está en la biblioteca.
  const done = new Set(ld('cuberig.banks.done', ld('cuberig.banks.v1', false) ? ['worship', 'ac30', 'markv', 'moderno', 'boutique'] : ['worship']));
  const keep = S.sc.active;
  for (const d of SOUND_BANKS) {
    if (done.has(d.id)) continue;
    const has = lib.some((it) => it.kind === 'nam' && d.scenes[0].amp.some((w) => it.name.toLowerCase().includes(w)));
    if (!has) continue;
    if (await addSoundBank(d, { auto: true, quiet: true, lib })) made.push(d.title);
    done.add(d.id);
  }
  sv('cuberig.banks.done', [...done]);
  if (made.length && keep >= 0 && keep < S.sc.list.length) setScene(keep, 'bank');
  if (made.length) toast(`Bancos de sonido nuevos: ${made.join(', ')}. Cámbialos con el selector de bancos.`);
}
// «Medir ruido»: 2,5 s sin tocar; el umbral queda 8 dB por encima del ruido (tras la ganancia de entrada).
const NOISE = { on: false, pk: -120 };
function measureNoise() {
  if (!S.running || NOISE.on) return;
  NOISE.on = true; NOISE.pk = -120; renderDetail();
  toast('Midiendo el ruido: no toques las cuerdas');
  setTimeout(() => {
    NOISE.on = false;
    const th = Math.round(Math.min(-20, Math.max(-96, NOISE.pk + S.p.input + 8)));
    if (NOISE.pk <= -119) { toast('No llega señal: revisa la entrada', true); renderDetail(); return; }
    // Más de −45 dB no es ruido de fondo: se estaba tocando o la pedalera mete su sonido. No se toca la puerta.
    if (NOISE.pk > -45) { toast(`Ruido en ${Math.round(NOISE.pk)} dB: demasiado alto. Apaga las cuerdas con la mano y repite (la puerta no se ha cambiado).`, true); renderDetail(); return; }
    S.sc.list.forEach((x) => { x.p.gate = Math.round(Math.min(-20, Math.max(-96, NOISE.pk + (x.p.input || 0) + 8))); x.p.gateOn = true; });
    saveScenes(); send({ cmd: 'set', gate: th, gateOn: true });
    paintChain(); renderDetail();
    toast(`Ruido en ${Math.round(NOISE.pk)} dB · puerta a ${th} dB en todas las escenas`);
  }, 2500);
}
// «Analizar ruido»: con las cuerdas calladas, abre la puerta un momento (así suena el ruido mientras tocas)
// y mide el que sale con la escena entera y con cada bloque apagado. Dice qué bloque sube más el ruido.
// Al acabar todo vuelve como estaba.
const SCAN = { on: false, acc: null, res: null };
const SCAN_BLOCKS = [['compOn', 'Comp', 'comp'], ['pedalOn', 'Pedal', 'pedal'], ['pedal2On', 'Pedal 2', 'pedal2'], ['pedal3On', 'Pedal 3', 'pedal3'], ['modOn', 'Mod', 'mod'], ['delayOn', 'Delay', 'delay'], ['reverbOn', 'Reverb', 'reverb']];
const SCAN_TIPS = { comp: 'baja su Sustain o apágalo: el compresor sube el ruido tanto como la guitarra en las pausas', pedal: 'baja su Drive o Nivel, o cambia a un pedal más limpio', pedal2: 'baja su Drive o Nivel', pedal3: 'baja su Drive o Nivel', delay: 'baja su Mezcla o Repeticiones, o el Tono', reverb: 'baja su Mezcla o el Tono; el Shimmer también sube el soplido' };
async function scanNoise() {
  if (!S.running || SCAN.on || NOISE.on) return;
  SCAN.on = true; SCAN.res = null; renderDetail();
  toast('Analizando el ruido: no toques las cuerdas unos segundos');
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  const pow = (v) => (v.length ? 10 * Math.log10(v.reduce((a, x) => a + Math.pow(10, x / 10), 0) / v.length) : -120);
  const grab = async (ms) => { SCAN.acc = { out: [], in: [] }; await wait(ms); const a = SCAN.acc; SCAN.acc = null; return { out: pow(a.out), in: pow(a.in) }; };
  try {
    send({ cmd: 'set', gateOn: false });
    await wait(500);
    const base = await grab(1000);
    const parts = [];
    for (const [k, name, id] of SCAN_BLOCKS) {
      if (!S.p[k]) continue;
      if (PEDALS.includes(id) && !(S.order.includes(id) && S[id]?.key)) continue;
      send({ cmd: 'set', [k]: false }); await wait(500);
      const m = await grab(700);
      send({ cmd: 'set', [k]: true }); await wait(250);
      parts.push({ name, id, db: Math.round((base.out - m.out) * 10) / 10 });
    }
    SCAN.res = { at: S.sc.active, in: base.in, out: base.out, parts: parts.sort((a, b) => b.db - a.db) };
    if (base.in > -45) SCAN.res.playing = true;
  } finally { send({ cmd: 'set', ...S.p, master }); SCAN.on = false; renderDetail(); }
}
function scanReport() {
  const R = SCAN.res; if (!R || R.at !== S.sc.active) return '';
  const r1 = (v) => String(Math.round(v)).replace('-', '−');
  if (R.playing) return '<div class="scan"><p class="note">Llegaba señal fuerte por la entrada: se estaba tocando. Calla las cuerdas con la mano y repite.</p></div>';
  const top = R.parts.filter((p) => p.db >= 1);
  const rows = top.map((p) => `<li><b>${esc(p.name)}</b><span>sube el ruido ${String(p.db).replace('.', ',')} dB · ${SCAN_TIPS[p.id]}</span></li>`).join('');
  const src = R.in > -66 ? `La entrada ya llega con bastante ruido (${r1(R.in)} dB): revisa cable, tierra y el volumen de la guitarra; los presets de la pedalera deben ser los limpios.` : 'El resto del ruido viene de la entrada y de la ganancia del ampli: bajar Ganancia o los Agudos y la Presencia del ampli lo reduce.';
  return `<div class="scan"><p class="scan-head">Ruido mientras tocas en esta escena: <b>${r1(R.out)} dB</b> a la salida · entrada ${r1(R.in)} dB</p>
    ${rows ? `<ul>${rows}</ul>` : '<p class="note">Ningún efecto sube el ruido de forma notable.</p>'}<p class="note">${src} En las pausas lo corta la puerta.</p></div>`;
}
async function removeBank() {
  if (banks() < 2) return;
  const b = bankOf(S.sc.active);
  if (!await confirmDialog({ icon: 'trash', title: `Quitar el banco ${b + 1}`, text: 'Se borran sus 3 escenas. No se puede deshacer.', ok: 'Quitar', danger: true })) return;
  const k = S.sc.active % SCENE_N;
  S.sc.list.splice(b * SCENE_N, SCENE_N);
  S.sc.active = -1;
  setScene(Math.min(b, banks() - 1) * SCENE_N + k, 'bank');
  prune();
}
function copyScene(from, to) {
  if (from === to) return;
  const name = S.sc.list[to].name;
  S.sc.list[to] = { ...clone(S.sc.list[from]), name };
  saveScenes(); prune();
  // Se va a la escena copiada (aunque sea de otro banco), para verla seleccionada y poder retocarla.
  setScene(to, 'click');
  toast(`${sceneLabel(from)} copiada en ${sceneLabel(to)} · ya estás en ella`);
}

let autoRunDone = false;
E?.on((ev) => {
  if (ev.ev === 'ready') {
    send({ cmd: 'devices' }); pushAll();
    autoSoundBanks();
  }
  else if (ev.ev === 'devices') {
    S.devices = ev; pickDefaults(); if (S.mode === 'laptop') paintTop();
    // Al abrir CubeRig: si el audio estaba encendido la última vez, arranca solo (para el directo).
    if (!autoRunDone) { autoRunDone = true; if (ld('cuberig.lt.autorun', false) && S.mode === 'laptop' && !S.running && !S.starting) setTimeout(() => { if (!S.running && !S.starting) startAudio(); }, 800); }
  }
  else if (ev.ev === 'started') { S.running = true; S.starting = false; S.started = ev; if (TUN.on) send({ cmd: 'tuner', on: true }); paintTop(); paintChain(); if (S.mode === 'laptop') renderDetail(); paintTunerValue(); toast('Audio en marcha · ' + latencyText()); }
  else if (ev.ev === 'stopped') { S.running = false; S.started = null; paintTop(); paintChain(); if (S.mode === 'laptop') renderDetail(); paintTunerValue(); }
  else if (ev.ev === 'tuner') onTuner(ev);
  else if (ev.ev === 'meter') { S.meter = ev; paintMeters(); if (NOISE.on) NOISE.pk = Math.max(NOISE.pk, ev.in); if (SCAN.acc) { SCAN.acc.out.push(ev.out); SCAN.acc.in.push(ev.in); } }
  else if (ev.ev === 'nam' || ev.ev === 'ir') {
    if (ev.ev === 'nam' && !ev.ok) toast('No se pudo cargar el modelo: ' + (ev.message || ''), true);
    if (ev.ev === 'ir' && !ev.ok && !ev.cleared) toast('No se pudo cargar la IR: ' + (ev.message || ''), true);
    if (ev.ev === 'nam' && ev.ok && !ev.cleared && ev.key) {
      // Volumen medido y consumo: valen para todas las escenas que usan ese modelo.
      for (const x of S.sc.list) for (const slot of NAM_SLOTS) if (x[slot]?.key === ev.key) Object.assign(x[slot], { loudness: ev.loudness, trimDb: ev.trimDb, cpu: ev.cpu, loadMs: ev.loadMs });
      saveScenes(); if (S.mode === 'laptop' && NAM_SLOTS.includes(S.sel)) renderDetail(); cpuCheck(); paintLib();
    }
    if (ev.preload && pending > 0 && --pending === 0) applyScene();
  }
  else if (ev.ev === 'use' && !ev.ok && ev.missing?.length) {
    // El motor no tiene algo (por ejemplo, se reinició): se vuelve a cargar todo.
    pushAll();
  }
  else if (ev.ev === 'measure') onMeasure(ev);
  else if (ev.ev === 'error') { S.starting = false; toast(ev.message || 'Error del motor de audio', true); paintTop(); }
  else if (ev.ev === 'exit') { S.running = false; S.starting = false; paintTop(); paintChain(); if (ev.code) toast('El motor de audio se cerró (' + ev.code + ')', true); }
});
function pickDefaults() {
  const cube = (l) => l.find((d) => /usb-audio|cube/i.test(d.name))?.name || '';
  if (!S.cfg.in || !S.devices.capture.some((d) => d.name === S.cfg.in)) S.cfg.in = cube(S.devices.capture) || S.devices.capture.find((d) => d.default)?.name || '';
  if (!S.cfg.out || !S.devices.playback.some((d) => d.name === S.cfg.out)) S.cfg.out = cube(S.devices.playback) || S.devices.playback.find((d) => d.default)?.name || '';
}
const profile = () => PROFILES.find((p) => p.id === S.cfg.profile) || PROFILES[0];
function latencyText() {
  if (S.measuredMs && S.running) return `latencia medida ${Math.round(S.measuredMs)} ms`;
  const st = S.started; if (!st) return '';
  return `bloques de ${(st.outPeriod / 48).toFixed(1).replace('.', ',')} ms`;
}

// Loopback de la pedalera: apagado mientras suena (si no, la salida vuelve a entrar y acopla).
async function loopback(on) { if (!dev.state.connected) return; try { await dev.setLoopback(on); } catch (_) {} }
async function startAudio() {
  if (!E || S.starting) return;
  S.starting = true; paintTop();
  if (dev.state.connected) { try { S.loopbackWas = await dev.getLoopback(); } catch (_) { S.loopbackWas = null; } await loopback(false); }
  const pr = profile();
  send({ cmd: 'start', in: S.cfg.in, out: S.cfg.out, period: pr.period, periods: 2, exclusive: pr.exclusive });
}
async function stopAudio() {
  send({ cmd: 'stop' });
  if (S.loopbackWas) await loopback(true);
  S.loopbackWas = null;
}
let pedalWasConnected = dev.state.connected, restartT = 0;
function restartAudioSoon() {
  clearTimeout(restartT);
  restartT = setTimeout(async () => {
    await stopAudio(); await new Promise((r) => setTimeout(r, 400)); await startAudio();
    // Si la tarjeta todavía no estaba lista, un segundo intento.
    setTimeout(() => { if (!S.running && !S.starting) startAudio(); }, 3000);
    toast('La pedalera se volvió a conectar: audio reiniciado');
  }, 1800);
}
// Medición real: un clic sale, vuelve por el loopback de la pedalera y se cronometra.
async function measure() {
  if (!S.running) return;
  if (!dev.state.connected) { toast('Para medir, la pedalera tiene que estar conectada (se usa su loopback)', true); return; }
  S.busy = 'measure'; paintTop();
  send({ cmd: 'set', volume: -90 });
  await loopback(true);
  send({ cmd: 'measure' });
}
async function onMeasure(ev) {
  await loopback(false);
  send({ cmd: 'set', volume: S.p.volume });
  S.busy = '';
  if (ev.ok) { S.measuredMs = ev.ms; sv('cuberig.lt.measured', ev.ms); toast(`Latencia real (ida y vuelta): ${Math.round(ev.ms)} ms`); }
  else toast(ev.message || 'No se pudo medir', true);
  paintTop();
}

// ── Carga de archivos ────────────────────────────────────────────────────
function namMeta(text) {
  try {
    const j = JSON.parse(text);
    const m = j.metadata || j.config?.submodels?.[j.config.submodels.length - 1]?.model?.metadata || {};
    return { gear: [m.gear_make, m.gear_model].filter(Boolean).join(' '), type: m.gear_type || '', tone: m.tone_type || '', author: m.modeled_by || '', arch: j.architecture || '' };
  } catch (_) { return null; }
}
async function loadNamFile(slot, file) {
  try { await loadNamFile0(slot, file); } catch (err) { toast('No se pudo cargar el modelo: ' + err.message, true); }
}
async function loadNamFile0(slot, file) {
  const text = await file.text();
  const meta = namMeta(text);
  if (!meta) { toast('El archivo no es un modelo .nam', true); return; }
  if (text.length > 6e6) { toast('Modelo demasiado grande', true); return; }
  const key = await E.libPut('nam', text, file.name.replace(/\.nam$/i, ''));
  if (!key) { toast('El archivo no es un modelo .nam', true); return; }
  S[slot] = { name: file.name.replace(/\.nam$/i, ''), meta, key };
  saveScenes();
  E.loadKey('nam', slot, key, S[slot].name, false);
  send({ cmd: 'use', [slot]: key });
  prune();
  S.sel = slot; paintChain(); renderDetail();
  toast(`${shortName(S[slot])} → ${slot === 'amp' ? 'ampli' : BLOCKS.find((b) => b.id === slot).name.toLowerCase()} · ${sceneLabel(S.sc.active)}`);
}
async function loadCabFile(file) {
  try {
    const w = parseWav(new Uint8Array(await file.arrayBuffer()));
    const ir = prepareCabIr(w);
    const key = await E.libPut('ir', floatsToBase64(ir.samples), file.name.replace(/\.wav$/i, ''));
    S.cab = { name: file.name.replace(/\.wav$/i, ''), ms: ir.ms, key };
    irSamples.set(key, ir.samples);
    saveScenes();
    E.loadKey('ir', null, key, S.cab.name, false);
    send({ cmd: 'use', cab: key });
    prune();
    S.sel = 'cab'; paintChain(); renderDetail();
    toast(`${S.cab.name} → gabinete · ${sceneLabel(S.sc.active)}`);
  } catch (err) { toast('No se pudo leer la IR: ' + err.message, true); }
}
// ── Biblioteca y tienda integrada ────────────────────────────────────────
// Cargar en la escena actual algo que ya está en la biblioteca (descargado o usado antes).
async function useNamKey(slot, key, name) {
  const text = await E.libGet('nam', key); const meta = text && namMeta(text);
  if (!meta) { toast('Ese modelo ya no está en la biblioteca', true); return; }
  S[slot] = { name, meta, key }; saveScenes();
  E.loadKey('nam', slot, key, name, false); send({ cmd: 'use', [slot]: key }); prune();
  if (S.mode !== 'laptop') setMode('laptop');
  S.sel = slot; paintChain(); renderDetail();
  toast(`${shortName(S[slot])} → ${slot === 'amp' ? 'ampli' : BLOCKS.find((b) => b.id === slot).name.toLowerCase()} · ${sceneLabel(S.sc.active)}`);
  paintLib();
}
async function useIrKey(key, name) {
  const b64 = await E.libGet('ir', key); if (!b64) { toast('Esa IR ya no está en la biblioteca', true); return; }
  const smp = base64ToFloats(b64); irSamples.set(key, smp);
  S.cab = { name, ms: smp.length / 48, key }; saveScenes();
  E.loadKey('ir', null, key, name, false); send({ cmd: 'use', cab: key }); prune();
  if (S.mode !== 'laptop') setMode('laptop');
  S.sel = 'cab'; paintChain(); renderDetail();
  toast(`${name} → gabinete · ${sceneLabel(S.sc.active)}`);
}
const STORE = { pedal: 'https://www.tone3000.com/search?gear=pedal', amp: 'https://www.tone3000.com/search?gear=amp', ir: 'https://www.tone3000.com/search?gear=ir', home: 'https://www.tone3000.com/' };
const openStore = (what) => (E?.openStore ? E.openStore(STORE[what] || STORE.home) : window.open(STORE[what] || STORE.home));

// Aviso de descargas: cada archivo que llega de la tienda con botones para usarlo ya.
const DL = { items: [] };
function paintDownloads() {
  let el = $('#dl-card');
  if (!el) { el = document.createElement('div'); el.id = 'dl-card'; el.className = 'dl-card'; el.setAttribute('role', 'status'); document.body.append(el);
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-dl-close]')) { DL.items = []; paintDownloads(); return; }
      const b = e.target.closest('[data-dl-use]'); if (!b) return;
      const it = DL.items[+b.dataset.i]; if (!it) return;
      if (b.dataset.dlUse === 'pdcab') { window.dispatchEvent(new CustomEvent('cuberig:lib', { detail: { kind: 'ir', key: it.key, name: it.name } })); return; }
      if (S.mode !== 'laptop') setMode('laptop');
      if (b.dataset.dlUse === 'cab') useIrKey(it.key, it.name); else if (b.dataset.dlUse === 'pedal') placeNam(it.key, it.name); else useNamKey('amp', it.key, it.name);
    });
    // Al tocar fuera se recoge (si no queda nada descargándose), para no tapar el panel de abajo.
    document.addEventListener('pointerdown', (e) => { if (!el.hidden && !el.contains(e.target) && !e.target.closest('.lt-store, [data-ir="store"], .btn-t3k') && !DL.items.some((x) => x.busy)) { DL.items = []; paintDownloads(); } }); }
  el.hidden = !DL.items.length; if (!DL.items.length) return;
  const pd = S.mode !== 'laptop';
  el.innerHTML = `<div class="dl-head">${icon('download')}<b>Descargas de TONE3000</b><button type="button" class="dl-x" data-dl-close aria-label="Cerrar">${icon('close')}</button></div>
    ${DL.items.map((it, i) => `<div class="dl-item${it.busy ? ' busy' : ''}${it.error ? ' err' : ''}"><div><b title="${esc(it.name)}">${esc(shortName({ name: it.name }))}</b><small>${it.busy ? 'Descargando…' : it.error ? esc(it.error) : it.kind === 'ir' ? 'IR guardada en la biblioteca' : 'Modelo guardado en la biblioteca'}</small></div>
      ${it.key ? (it.kind === 'ir' ? (pd ? `<button type="button" class="btn btn-primary" data-dl-use="pdcab" data-i="${i}">Abrir en Cab</button>` : `<button type="button" class="btn btn-primary" data-dl-use="cab" data-i="${i}">Al gabinete</button>`)
        : `<button type="button" class="btn ${it.gearType === 'pedal' ? 'btn-primary' : 'btn-ghost'}" data-dl-use="pedal" data-i="${i}">Al pedal</button><button type="button" class="btn ${it.gearType === 'pedal' ? 'btn-ghost' : 'btn-primary'}" data-dl-use="amp" data-i="${i}">Al ampli</button>`) : ''}</div>`).join('')}
    <p class="dl-note">${pd ? 'Las IR se prueban en el Cab de la pedalera. Los modelos .nam suenan en el modo portátil.' : `Se usa en la escena que suena: ${esc(sceneLabel(S.sc.active))}.`}</p>`;
}
function dlAdd(it) {
  const i = DL.items.findIndex((x) => x.busy && x.file === it.file);
  if (i >= 0) DL.items.splice(i, 1);
  DL.items.unshift(it); DL.items.length = Math.min(DL.items.length, 5); paintDownloads();
}
E?.on((ev) => {
  if (ev.ev !== 'store') return;
  if (ev.kind === 'start') { if (!/\.(nam|wav|zip)$/i.test(ev.name)) return; dlAdd({ name: ev.name.replace(/\.(nam|wav|zip)$/i, ''), busy: true, file: ev.name.replace(/\.(nam|wav|zip)$/i, '') }); return; }
  if (ev.kind === 'zipdone') { DL.items = DL.items.filter((x) => !(x.busy && x.file === ev.name)); paintDownloads(); if (ev.count > 1) toast(`${ev.name}: ${ev.count} archivos guardados en la biblioteca`); return; }
  if (ev.kind === 'nam') dlAdd(ev.ok ? { name: ev.name, kind: 'nam', key: ev.key, gearType: ev.gearType, file: ev.name } : { name: ev.name, error: 'No es un modelo .nam válido', file: ev.name });
  else if (!ev.ok) dlAdd({ name: ev.name, error: ev.message || 'No se pudo usar', file: ev.name });
});
E?.onStoreWav?.(async ({ file, name }) => {
  try {
    const bytes = await E.readWav(file); if (!bytes) throw new Error('No se pudo leer el archivo');
    const ir = prepareCabIr(parseWav(new Uint8Array(bytes)));
    const key = await E.libPut('ir', floatsToBase64(ir.samples), name);
    irSamples.set(key, ir.samples);
    dlAdd({ name, kind: 'ir', key, file: name });
    window.dispatchEvent(new CustomEvent('cuberig:lib', { detail: { kind: 'ir', key, name } }));
  } catch (err) { dlAdd({ name, error: 'IR no válida: ' + err.message, file: name }); }
});

function pickFiles(accept, fn) {
  const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = true;
  i.onchange = () => { if (i.files?.length) fn([...i.files]); }; i.click();
}
function pickFile(accept, fn) {
  const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
  i.onchange = () => { const f = i.files?.[0]; if (f) fn(f); }; i.click();
}

// ── Interfaz ─────────────────────────────────────────────────────────────
let toastFn = () => {};
const toast = (m, e) => toastFn(m, e);

function paintTop() {
  const t = $('#lt-top'); if (!t) return;
  const opt = (list, cur) => list.map((d) => `<option${d.name === cur ? ' selected' : ''}>${esc(d.name)}</option>`).join('') || '<option value="">(sin dispositivos)</option>';
  const pr = profile();
  const live = S.running;
  t.innerHTML = `
    <div class="lt-field"><span>Entrada</span><select data-cfg="in">${opt(S.devices.capture, S.cfg.in)}</select></div>
    <div class="lt-field"><span>Salida</span><select data-cfg="out">${opt(S.devices.playback, S.cfg.out)}</select></div>
    <div class="lt-field"><span>Latencia</span><select data-cfg="profile" title="${esc(pr.note)}">${PROFILES.map((p) => `<option value="${p.id}"${p.id === pr.id ? ' selected' : ''}>${p.name}</option>`).join('')}</select></div>
    <button type="button" class="btn btn-icon ${live ? 'btn-stop' : 'btn-primary'} lt-power" data-act="power"${!E || S.starting ? ' disabled' : ''} title="${S.starting ? 'Encendiendo el audio…' : live ? 'Parar el audio' : 'Encender el audio'}" aria-label="${live ? 'Parar el audio' : 'Encender el audio'}">${icon('power')}</button>
    <button type="button" class="btn btn-ghost btn-icon lt-tuner${TUN.on ? ' on' : ''}" data-act="tuner"${E ? '' : ' disabled'} aria-pressed="${TUN.on}" title="Afinador${tunerFsHint()}" aria-label="Afinador">${icon('tuner')}</button>
    <div class="lt-stats">
      <span class="lt-stat"><i class="dot${live ? ' on' : ''}"></i>${live ? esc(latencyText()) : E ? 'Audio parado' : 'Motor no disponible'}</span>
      ${live ? `<button type="button" class="linkbtn" data-act="measure"${S.busy ? ' disabled' : ''} title="Usa el loopback de la pedalera para cronometrar un clic">${S.busy === 'measure' ? 'Midiendo…' : 'Medir latencia'}</button>` : ''}
      <span class="lt-stat" data-ref="cpu"></span>
    </div>
    <button type="button" class="btn btn-ghost btn-t3k lt-store" data-act="store" title="Buscar y descargar pedales y amplis NAM en TONE3000 sin salir de CubeRig"><img class="t3k" src="t3k.svg" alt="TONE3000"><span class="lbl">Sonidos</span></button>`;
  t.querySelectorAll('[data-cfg]').forEach((s) => s.addEventListener('change', () => { S.cfg[s.dataset.cfg] = s.value; sv('cuberig.lt.cfg', S.cfg); if (S.running) startAudio(); else paintTop(); }));
  t.querySelector('[data-act="power"]')?.addEventListener('click', () => { sv('cuberig.lt.autorun', !S.running); return S.running ? stopAudio() : startAudio(); });
  t.querySelector('[data-act="measure"]')?.addEventListener('click', measure);
  t.querySelector('[data-act="tuner"]')?.addEventListener('click', () => toggleTuner());
  t.querySelector('[data-act="store"]')?.addEventListener('click', () => openStore('pedal'));
  paintMeters();
}

function meterHtml(id, label) { return `<div class="endcap lt-meter${id === 'out' ? ' fx-out' : ' fx-in'}" data-meter="${id}"${id === 'out' ? ' data-fx="out" title="Volumen master"' : id === 'in' ? ' title="Nivel de entrada de esta escena" role="button"' : ''}><span class="cap-anchor"><span class="lt-meter-bar"><i></i></span><b>${label}</b></span></div>`; }
function paintMeters() {
  const set = (id, db) => {
    const m = document.querySelector(`[data-meter="${id}"] i`); if (!m) return;
    const t = Math.max(0, Math.min(1, (db + 60) / 60));
    m.style.transform = `scaleY(${t})`;
    m.closest('.endcap').classList.toggle('hot', db > -3);
  };
  set('in', S.running ? S.meter.in : -120); set('out', S.running ? S.meter.out : -120);
  const c = document.querySelector('[data-ref="cpu"]'); if (c) c.textContent = S.running ? `Procesador ${Math.round((S.meter.cpu || 0) * 100)} %` : '';
  const g = document.querySelector('[data-fx="input"]'); if (g) g.classList.toggle('gate-closed', S.running && S.p.gateOn && !S.meter.gate);
  const gr = document.querySelector('#lt-detail [data-ref="gr"]'); if (gr) gr.textContent = !S.p.compOn ? 'Compresor apagado' : S.running ? `Compresión: −${(S.meter.comp || 0).toFixed(1).replace('.', ',')} dB` : 'Enciende el audio para ver cuánto comprime';
}

const isOn = (b) => (isPedal(b.id) ? S.p[b.id + 'On'] && !!S[b.id] : b.id === 'amp' ? S.p.ampOn && !!S.amp : b.id === 'cab' ? S.p.cabOn && !!S.cab : b.id === 'input' ? S.p.gateOn : SWITCHED.includes(b.id) ? !!S.p[b.id + 'On'] : true);
const fmtMs = (v) => Math.round(v) + ' ms', fmtS = (v) => String(Math.round(v * 10) / 10).replace('.', ',') + ' s', fmtPct = (v) => Math.round(v) + ' %', fmtKhz = (v) => String(Math.round(v * 10) / 10).replace('.', ',') + ' kHz';
const compSub = () => (S.p.compOn ? `${fmtPct(S.p.compSustain)} · ${fmtPct(S.p.compBlend)}` : 'Apagado');
const ambSub = (id) => (id === 'delay' ? `${DELAY_TYPES[S.p.delayType | 0]} · ${fmtMs(S.p.delayMs)}` : `${REVERB_TYPES[S.p.reverbType | 0]} · ${fmtS(S.p.reverbDecay)}`);
const modSub = () => `${MOD_TYPES[S.p.modType | 0][0]} · ${fmtHz(S.p.modRate)}`;
const fmtHz = (v) => String(Math.round(v * 100) / 100).replace('.', ',') + ' Hz';
const ltKnob = (k) => ({ k, r: knobAngle(S.p[k], LT_RANGES[k][0], LT_RANGES[k][1]) });
const fmtDbShort = (v) => (v > 0 ? '+' : '') + String(v).replace('.', ',') + ' dB';
function blockHtml(b) {
  const on = isOn(b);
  if (b.kind === 'amp') return ampHtml({ on, brand: 'NAM', look: ampLook(S.amp), knobs: [ltKnob('ampLevel')], title: S.amp ? (S.amp.meta?.gear || shortName(S.amp)) : 'Sin modelo', sub: S.amp ? '' : 'Carga un .nam' });
  if (b.kind === 'cab') return cabHtml({ on, name: S.cab ? S.cab.name : 'Sin IR', empty: !S.cab });
  if (b.id === 'input') return stompHtml({ id: 'input', name: 'Entrada', on, sub: S.p.gateOn ? `Puerta ${S.p.gate} dB` : 'Puerta apagada', knobs: [ltKnob('input'), ltKnob('gate')] });
  if (isPedal(b.id)) {
    const m = S[b.id];
    if (!m) return stompHtml({ id: b.id, name: b.name, on, sub: 'Vacío', knobs: [ltKnob(b.id + 'Level')] });
    return stompHtml({ id: b.id, name: b.name, title: m.meta?.gear || shortName(m), on, sub: '', knobs: [ltKnob(b.id + 'Level')], look: pedalLook(m) });
  }
  if (b.id === 'comp') return stompHtml({ id: 'comp', name: 'Comp', on, sub: compSub(), knobs: ['compSustain', 'compBlend'].map(ltKnob) });
  if (b.id === 'mod') return stompHtml({ id: 'mod', name: 'Mod', on, sub: modSub(), knobs: ['modRate', 'modDepth', 'modMix'].map(ltKnob) });
  if (AMBIENT.includes(b.id)) return stompHtml({ id: b.id, name: b.name, on, sub: ambSub(b.id), knobs: (b.id === 'delay' ? ['delayMs', 'delayFb', 'delayMix'] : ['reverbDecay', 'reverbMix']).map(ltKnob) });
  return stompHtml({ id: b.id, name: 'EQ', on, toggle: false, sub: `Volumen ${fmtDbShort(S.p.volume)}`, knobs: ['bass', 'mid', 'treble', 'presence', 'volume'].map(ltKnob) });
}
function paintChain() {
  const c = $('#lt-chain'); if (!c) return;
  const blocks = [BLOCKS[0], BLOCKS.find((b) => b.id === 'comp'), ...S.order.map((id) => BLOCKS.find((b) => b.id === id)), ...AMBIENT.map((id) => BLOCKS.find((b) => b.id === id))];
  c.innerHTML = `${meterHtml('in', 'In')}${blocks.map(blockHtml).join('')}${meterHtml('out', 'Out')}`;
  c.querySelector('.fx-out')?.classList.toggle('sel', S.sel === 'out');
  c.querySelectorAll('.fx').forEach((b) => {
    b.classList.toggle('sel', b.dataset.fx === S.sel);
    if (MOVABLE.includes(b.dataset.fx)) { b.draggable = true; b.title = 'Arrastra para cambiar el orden de la cadena'; }
  });
  requestAnimationFrame(drawCables);
  paintMeters();
}
function drawCables() {
  const board = $('#lt-board'), svg = $('#lt-cables'); if (!board || !svg || board.offsetParent === null) return;
    svg.style.width = svg.style.height = '0'; fitChain(board, $('#lt-chain')); const W = board.scrollWidth, H = board.scrollHeight;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.width = W + 'px'; svg.style.height = H + 'px';
  svg.innerHTML = cablesSvg(board, $('#lt-chain'));
}

function setP(k, v) {
  S.p[k] = v; saveP(); send({ cmd: 'set', [k]: v });
  // Tocar un ajuste de un efecto apagado lo enciende: si no, se ajusta sin oír nada.
  const fx = SWITCHED.find((id) => k.startsWith(id) && k !== id + 'On');
  if (fx && !S.p[fx + 'On']) {
    S.p[fx + 'On'] = true; saveP(); send({ cmd: 'set', [fx + 'On']: true }); paintChain();
    document.querySelectorAll(`#lt-detail [data-onoff="${fx}"]`).forEach((b) => { b.classList.add('on'); b.textContent = 'Encendido'; });
  }
  if (LT_RANGES[k]) document.querySelectorAll(`#lt-chain .mini[data-k="${k}"]`).forEach((m) => m.style.setProperty('--r', ltKnob(k).r));
  // Subtítulos que dependen de un valor (puerta, volumen) al día sin repintar la cadena.
  if (/^comp/.test(k)) { const el = document.querySelector(`#lt-chain [data-fx="comp"] :is(.blk-sub b, .plate small)`); if (el) el.textContent = compSub(); }
  if (/^mod/.test(k)) { const el = document.querySelector(`#lt-chain [data-fx="mod"] :is(.blk-sub b, .plate small)`); if (el) el.textContent = modSub(); }
  if (/^(delay|reverb)/.test(k)) { const id = k.startsWith('delay') ? 'delay' : 'reverb', el = document.querySelector(`#lt-chain [data-fx="${id}"] :is(.blk-sub b, .plate small)`); if (el) el.textContent = ambSub(id); }
  if (k === 'gate' || k === 'volume') { const el = document.querySelector(`#lt-chain [data-fx="${k === 'gate' ? 'input' : 'eq'}"] :is(.blk-sub b, .plate small)`); if (el) el.textContent = k === 'gate' ? (S.p.gateOn ? `Puerta ${v} dB` : 'Puerta apagada') : `Volumen ${fmtDbShort(v)}`; }
}
function setOrder(o) {
  if (!validOrder(o) || o.join() === S.order.join()) return;
  S.order = [...o]; saveScenes();
  send({ cmd: 'set', order: S.order }); paintChain();
}
// Arrastrar un bloque sobre otro en la ventana: se coloca en su sitio.
function initDrag(chain) {
  let dragId = null;
  chain.addEventListener('dragstart', (e) => {
    const b = e.target.closest('[data-fx]'); if (!b || !MOVABLE.includes(b.dataset.fx)) return;
    dragId = b.dataset.fx; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-cuberig-block', dragId);
    requestAnimationFrame(() => b.classList.add('dragging'));
  });
  chain.addEventListener('dragend', () => { dragId = null; chain.querySelectorAll('.dragging, .drop-before, .drop-after').forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after')); });
  const target = (e) => {
    const b = e.target.closest('[data-fx]'); if (!b || !dragId || !MOVABLE.includes(b.dataset.fx) || b.dataset.fx === dragId) return null;
    const r = b.getBoundingClientRect(); return { b, after: e.clientX > r.left + r.width / 2 };
  };
  chain.addEventListener('dragover', (e) => {
    if (libDrag) {
      const t = libTarget(e, chain);
      chain.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into'));
      if (!t) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
      if (t.into) t.into.classList.add('drop-into'); else t.b.classList.add(t.after ? 'drop-after' : 'drop-before');
      return;
    }
    if (!dragId) return;
    e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move';
    chain.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    const t = target(e); if (t) t.b.classList.add(t.after ? 'drop-after' : 'drop-before');
  });
  chain.addEventListener('drop', (e) => {
    if (libDrag) { e.preventDefault(); e.stopPropagation(); const t = libTarget(e, chain); chain.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into')); onLibDrop(t); return; }
    if (!dragId) return;
    e.preventDefault(); e.stopPropagation();
    const t = target(e); if (!t) return;
    const o = S.order.filter((id) => id !== dragId);
    o.splice(o.indexOf(t.b.dataset.fx) + (t.after ? 1 : 0), 0, dragId);
    setOrder(o);
  });
}

// ── Pedales en la cadena y biblioteca lateral ───────────────────────────
// Un modelo de la biblioteca entra en un hueco de pedal: el que se indique, uno vacío de la cadena
// o uno nuevo (hasta 3), que se coloca en `at` (posición en la cadena) o justo antes del ampli.
async function placeNam(key, name, { slot = null, at = null } = {}) {
  if (!slot) {
    slot = PEDALS.find((x) => S.order.includes(x) && !S[x]) || PEDALS.find((x) => !S.order.includes(x));
    if (!slot) { toast('Caben 3 pedales: suéltalo encima de uno para cambiarlo, o quita alguno', true); return; }
  }
  if (!S.order.includes(slot)) {
    const o = [...S.order]; let i = at ?? o.indexOf('amp'); if (i < 0) i = 0;
    o.splice(i, 0, slot); S.order = o;
    S.p[slot + 'On'] = true; S.p[slot + 'Level'] = 0;
    send({ cmd: 'set', order: S.order, [slot + 'On']: true, [slot + 'Level']: 0 });
  }
  await useNamKey(slot, key, name);
}
// Quita un pedal de la cadena (el primero se queda como hueco vacío, para soltar modelos en él).
// Clic derecho en un bloque: quitarlo de la cadena (pedales y Mod), encenderlo o apagarlo, o elegir otro.
function removeFromChain(id) {
  if (id === 'mod') {
    S.p.modOn = false; S.p.noMod = true; saveP(); S.order = S.order.filter((x) => x !== 'mod');
    send({ cmd: 'set', modOn: false, order: S.order }); if (S.sel === 'mod') S.sel = 'amp';
    saveScenes(); paintChain(); renderDetail(); paintLib(); return;
  }
  S[id] = null; S.order = S.order.filter((x) => x !== id);
  send({ cmd: 'use', [id]: null }); send({ cmd: 'set', order: S.order });
  if (S.sel === id) S.sel = 'amp';
  saveScenes(); prune(); paintChain(); renderDetail(); paintLib();
}
function chainMenu(e) {
  const b = e.target.closest('[data-fx]'); if (!b || S.mode !== 'laptop') return;
  const id = b.dataset.fx, blk = BLOCKS.find((x) => x.id === id); if (!blk || id === 'out') return;
  e.preventDefault();
  document.querySelector('.ctx-menu')?.remove();
  const canRemove = isPedal(id) || id === 'mod';
  const canToggle = id !== 'eq' && (!NAM_SLOTS.includes(id) || S[id]) && (id !== 'cab' || S.cab);
  const tab = tabOfBlock(id);
  const items = [
    canToggle ? `<button type="button" data-ctx="toggle">${icon('power')}<span>${isOn(blk) ? 'Apagar' : 'Encender'}</span></button>` : '',
    tab ? `<button type="button" data-ctx="lib">${icon('library')}<span>${FX_TABS.includes(id) ? 'Presets en la biblioteca' : S[id] || (id === 'cab' && S.cab) ? 'Cambiar en la biblioteca' : 'Elegir en la biblioteca'}</span></button>` : '',
    canRemove ? `<hr><button type="button" class="danger" data-ctx="remove">${icon('trash')}<span>Quitar de la cadena</span></button>` : '',
  ].join('');
  if (!items) return;
  const m = document.createElement('div'); m.className = 'menu menu-icons ctx-menu'; m.setAttribute('role', 'menu');
  m.innerHTML = `<p class="menu-label">${esc(blk.name)}${S[id]?.name ? ' · ' + esc(shortName(S[id])) : ''}</p>${items}`;
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(e.clientX, innerWidth - r.width - 8) + 'px'; m.style.top = Math.min(e.clientY, innerHeight - r.height - 8) + 'px';
  const close = () => { m.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc1, true); };
  const away = (ev) => { if (!m.contains(ev.target)) close(); };
  const esc1 = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc1, true); });
  m.addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-ctx]')?.dataset.ctx; if (!a) return; close();
    if (a === 'toggle') toggle(id);
    else if (a === 'lib') openLib(true, id);
    else if (a === 'remove') removeFromChain(id);
  });
}
function removePedal(slot) {
  S[slot] = null;
  if (slot !== 'pedal') { S.order = S.order.filter((x) => x !== slot); send({ cmd: 'set', order: S.order }); }
  send({ cmd: 'use', [slot]: null });
  if (S.sel === slot) S.sel = 'amp';
  saveScenes(); prune(); paintChain(); renderDetail(); paintLib();
}
// Varios modelos NAM a la vez pesan: aviso si la escena pasa de lo que suele aguantar el procesador.
let cpuWarned = '';
function cpuCheck() {
  const tot = NAM_SLOTS.filter((x) => (x === 'amp' || S.order.includes(x)) && S.p[x + 'On'] && S[x]?.cpu != null).reduce((a, x) => a + S[x].cpu, 0);
  const id = S.sc.active + ':' + NAM_SLOTS.map((x) => S[x]?.key || '').join();
  if (tot > 0.8 && cpuWarned !== id) { cpuWarned = id; toast(`Esta escena usa mucho procesador (${Math.round(tot * 100)} %): si oyes cortes, sube la latencia o quita un pedal`, true); }
}

// ── Biblioteca: buscador con miniaturas (abajo, con la cadena a la vista) ──
// A la izquierda las categorías y filtros; arriba buscar y ordenar; en medio las miniaturas.
// Con el buscador abierto, tocar un bloque de la cadena cambia a su categoría y lo que se elige va a ese bloque.
const LIB = { open: false, tab: 'pedal', filt: 'all', q: '', sort: 'recent', list: [], loading: false };
const libGroup = (x) => (x.kind === 'ir' ? 'ir' : x.gearType === 'pedal' ? 'pedal' : x.gearType ? 'amp' : 'other');
const GEAR_TXT = { amp: 'Ampli', pedal: 'Pedal', amp_cab: 'Ampli con gabinete', amp_pedal_cab: 'Equipo completo', preamp: 'Previo' };
const TONE_TXT = { clean: 'Limpio', crunch: 'Crunch', overdrive: 'Overdrive', hi_gain: 'Alta ganancia', fuzz: 'Fuzz' };
// Tipo de cada modelo para ordenar la biblioteca por secciones. Casi ningún NAM trae su tipo, así que se deduce
// del nombre y del equipo; lo que no encaja va a «Otros».
const LIB_TYPES = {
  pedal: [['boost', 'Boost'], ['od', 'Overdrive'], ['dist', 'Distorsión'], ['fuzz', 'Fuzz'], ['comp', 'Compresores'], ['other', 'Otros']],
  amp: [['clean', 'Limpios'], ['edge', 'Al romper'], ['crunch', 'Crunch'], ['hi', 'Alta ganancia'], ['other', 'Otros']],
  ir: [['1', 'Gabinetes 1x12'], ['2', 'Gabinetes 2x12'], ['4', 'Gabinetes 4x12'], ['0', 'Otros gabinetes']],
  mod: MOD_TYPES.map((x, i) => [String(i), x[0]]),
  delay: DELAY_TYPES.map((x, i) => [String(i), x]),
  reverb: REVERB_TYPES.map((x, i) => [String(i), x]),
};
function libType(x) {
  if (x.kind === 'ir') { const n = cabSizeOf(x.name); return n >= 4 ? '4' : n >= 2 ? '2' : n ? '1' : '0'; }
  const t = `${x.name} ${x.gear || ''}`.toLowerCase(), tone = String(x.tone || '').toLowerCase();
  if (libGroup(x) === 'pedal' || (libGroup(x) === 'other' && /\b(od|ts|sd)-?\d|overdrive|drive|boost|fuzz|klon|maxon/.test(t))) {
    if (/compres|dyna ?comp|sustainer/.test(t)) return 'comp';
    if (/fuzz|muff|bender|fuzz ?face/.test(t) || tone === 'fuzz') return 'fuzz';
    if (/boost|fortin 33|\bep-?3\b|micro ?amp|treble|rangemaster/.test(t)) return 'boost';
    if (/\bds-?1\b|distortion|distorsi|\brat\b|metal|\bmt-?2\b|\bhm-?2\b|\bslo\b|precision drive|ceres|vesta|\bos-?2\b|wendigo|grind|\brot\b|alta ganancia/.test(t) || /hi_?gain|high-gain/.test(tone)) return 'dist';
    if (/overdrive|drive|\bod\b|\bod-?\d|\bts\d*\b|ts mini|screamer|klon|centaur|\bbb\b|bluesbreaker|plumes|\bsd-?1\b|808|timmy|badass|dirty tree|nightmare|805|\bbd-?2|morning glory|\bocd\b|king of tone|zen ?drive|jugendstil|preamp/.test(t)) return 'od';
    return libGroup(x) === 'pedal' ? 'other' : 'od';
  }
  const vol = /\bvol (\d+)/.exec(t); if (vol && !/dimed/.test(t)) { const v = +vol[1]; return v <= 15 ? 'clean' : v <= 35 ? 'edge' : 'crunch'; }
  if (/\bcrunch\b|media ganancia|ganancia media|jcm900 · canal a\b|puente mezcla/.test(t) && !/\blead\b/.test(t)) return 'crunch';
  if (/\blead\b|hi-?gain|high gain|alta ganancia|suhr rl \+|6505|6534|\bjsx\b|\bxxx\b|king kong|countess|savage|e530|mark iv|mig50|jcm900 · canal b|con boost|al máximo con|5153|5150|splawn|rockerverb|nightmare|\bg8\b|ch2 dimed|dimed - |canal 2 \(70s\)|bogner blue|\bod1\b|jcm900 · canal a g8|molecular/.test(t)) return 'hi';
  if (/al romper|\bedge\b|breakup|empujado|poco (gain|drive)|casi limpio|vol (20|35)\b|tweed|mk-i|\bjon|\bg2\b/.test(t)) return 'edge';
  if (/crunch|drive|\bod\b|dimed|vol (50|70)\b|altrock|\bg[46]\b|klon|ts9|\b805\b|al máximo|top boost|fat/.test(t)) return 'crunch';
  if (/clean|limpio|normal|\bch ?1\b|canal 1|vibrato|twin|deluxe|cálido|brillante|medios|canal 2|vol 15\b|\bnt?r\b|\bscp\b|\bbal\b/.test(t)) return 'clean';
  if (/clean/.test(tone)) return 'clean'; if (/crunch|breakup/.test(tone)) return tone.includes('crunch') ? 'crunch' : 'edge'; if (/high-?gain|hi_gain/.test(tone)) return 'hi';
  return 'other';
}
const libTypeName = (x) => (LIB_TYPES[x.kind === 'ir' ? 'ir' : libGroup(x) === 'amp' ? 'amp' : 'pedal'].find(([id]) => id === libType(x)) || [])[1] || '';
// Dónde está ese modelo en la escena que suena (hueco), si está.
const slotOfKey = (key) => NAM_SLOTS.find((x) => (x === 'amp' || S.order.includes(x)) && S[x]?.key === key) || null;
const inTab = (x, tab) => { const g = libGroup(x); return tab === 'ir' ? g === 'ir' : tab === 'pedal' ? g === 'pedal' || g === 'other' : g === 'amp' || g === 'other'; };
// Gabinete según el nombre de la IR (1x12, 2x12, 4x12…), para dibujarlo con sus conos.
const cabSizeOf = (name) => { const t = name || ''; const m = /([1-4])\s*x\s*1[02-5]/i.exec(t) || /\b([124])1[02]\b/.exec(t); if (m) return +m[1]; if (/\b1960|\b4x|\bjtm\b|\bos 4/i.test(t)) return 4; if (/twin|\bac30\b|\bdc30\b/i.test(t)) return 2; if (/deluxe|1x|\bp1[02]n\b|tweed/i.test(t)) return 1; return 0; };
const cabSize = (name) => cabSizeOf(name) || 1;
const libEntry = (x) => ({ name: x.name, meta: { gear: x.gear || '', tone: x.tone || '' } });
async function refreshLib() { if (!E?.libList) return; LIB.loading = true; LIB.list = await E.libList(); LIB.loading = false; paintLib(); }

// Miniaturas dibujadas (estilos propios, sin marcas).
const AMP_PANEL = { brit: '#c9a24a', american: '#c9ced2', tweed: '#d9b979', copper: '#b87443', metal: '#7d8288', cream: '#e8dfc8' };
function libArt(x, tab) {
  if (x.kind === 'ir') { const n = cabSize(x.name); return `<span class="la la-cab n${n}">${'<i class="spk"></i>'.repeat(n)}</span>`; }
  const e = libEntry(x), label = esc(shortName({ name: x.gear || x.name }).slice(0, 18));
  if (tab === 'amp' || (tab !== 'pedal' && libGroup(x) === 'amp')) {
    const look = autoAmpLook(e);
    return `<span class="la la-amp" style="--c:${AMP_PANEL[look] || AMP_PANEL.brit}"><i class="hd"></i><span class="pn">${'<i></i>'.repeat(5)}<i class="jw"></i></span><span class="gr"><em>${label}</em></span></span>`;
  }
  const L = PEDAL_LOOKS[autoPedalLook(e)] || PEDAL_LOOKS.green;
  return `<span class="la la-stomp kn-${L.knob}${L.finish ? ' fin-' + L.finish : ''}" style="--c:${L.color};--ink:${L.ink}"><i class="led"></i><span class="lk">${'<i></i>'.repeat(Math.min(4, L.labels.length))}</span><em>${label}</em><i class="fsw"></i></span>`;
}

// A qué bloque va lo que se toque (según la categoría y el bloque elegido en la cadena).
function libTargetSlot() {
  if (S.mode !== 'laptop') return 'pdcab';
  if (FX_TABS.includes(LIB.tab)) return LIB.tab;
  if (LIB.tab === 'ir') return 'cab';
  if (LIB.tab === 'amp') return 'amp';
  return isPedal(S.sel) && S.order.includes(S.sel) ? S.sel : null;   // null = pedal nuevo
}
function libTargetText() {
  const t = libTargetSlot();
  if (t === 'pdcab') return 'Al tocar: se abre en el Cab de la pedalera para probarla';
  if (t === 'cab') return 'Al tocar: va al gabinete de esta escena';
  if (t === 'amp') return 'Al tocar: cambia el ampli de esta escena';
  if (FX_TABS.includes(t)) return `Al tocar: se pone en el bloque ${BLOCKS.find((b) => b.id === t).name} de esta escena`;
  if (t) return `Al tocar: cambia ${BLOCKS.find((b) => b.id === t).name.toLowerCase()}${S[t] ? '' : ' (vacío)'}`;
  return 'Al tocar: añade un pedal a la cadena';
}

function paintLib() {
  const p = $('#lib-panel'); if (!p || p.hidden) return;
  const laptop = S.mode === 'laptop';
  if (!laptop && LIB.tab !== 'add') LIB.tab = 'ir';
  const fxTab = FX_TABS.includes(LIB.tab), addTab = LIB.tab === 'add';
  const favs = new Set(LIB.list.filter((x) => x.star).map((x) => x.kind + x.key));
  const usedKey = (x) => (x.kind === 'nam' ? slotOfKey(x.key) : laptop && S.cab?.key === x.key ? 'cab' : null);
  const base = fxTab ? FX_PRESETS[LIB.tab].map(([name, desc, pr], i) => ({ fx: LIB.tab, i, name, desc, pr, ft: String(pr[FX_TYPE_KEY[LIB.tab]]) })) : addTab ? [] : LIB.list.filter((x) => inTab(x, LIB.tab));
  const typeOf = (x) => (x.fx ? x.ft : libType(x));
  // Filtros de la columna izquierda (los de tipo de sonido solo si hay alguno).
  const filters = [['all', 'Todos', base.length]];
  if (!fxTab) filters.push(['star', 'Favoritos', base.filter((x) => favs.has(x.kind + x.key)).length]);
  if (laptop && !fxTab) filters.push(['scene', 'En esta escena', base.filter(usedKey).length]);
  for (const [t, l] of LIB_TYPES[LIB.tab] || []) { const n = base.filter((x) => typeOf(x) === t).length; if (n) filters.push(['type:' + t, l, n]); }
  if (!filters.some((f) => f[0] === LIB.filt)) LIB.filt = 'all';
  const q = LIB.q.trim().toLowerCase();
  const pass = (x) => {
    const f = LIB.filt;
    if (f === 'star' && !favs.has(x.kind + x.key)) return false;
    if (f === 'scene' && !usedKey(x)) return false;
    if (f.startsWith('type:') && typeOf(x) !== f.slice(5)) return false;
    return !q || `${x.name} ${x.gear || ''} ${x.author || ''} ${x.desc || ''}`.toLowerCase().includes(q);
  };
  const items = base.filter(pass).sort(fxTab ? () => 0 : LIB.sort === 'az' ? (a, b) => shortName({ name: a.name }).localeCompare(shortName({ name: b.name }), 'es') : (a, b) => (b.date || 0) - (a.date || 0));
  const count = (t) => (FX_PRESETS[t] ? FX_PRESETS[t].length : t === 'add' ? '' : LIB.list.filter((x) => inTab(x, t)).length);
  const cats = [...(laptop ? [['pedal', 'Pedales', 'drive'], ['mod', 'Modulación', 'mod'], ['delay', 'Delay', 'delay'], ['reverb', 'Reverb', 'reverb'], ['amp', 'Amplis', 'amp'], ['ir', 'IR de gabinete', 'cab']] : [['ir', 'IR de gabinete', 'cab']]), ['add', 'Añadir archivos', 'plus']];
  const side = cats.map(([t, l, ic]) => `${t === 'add' ? '<hr class="lb-hr">' : ''}<button type="button" class="lb-cat${LIB.tab === t ? ' on' : ''}${t === 'add' ? ' lb-cat-add' : ''}" data-lp-tab="${t}">${icon(ic)}<span>${l}</span><small>${count(t)}</small></button>
      ${LIB.tab === t && t !== 'add' ? `<div class="lb-filters">${filters.map(([f, l, n]) => `<button type="button" class="${LIB.filt === f ? 'on' : ''}" data-lp-filt="${f}">${f === 'star' ? icon('star') : ''}<span>${l}</span><small>${n}</small></button>`).join('')}</div>` : ''}`).join('');
  const target = libTargetSlot();
  const fxTile = (x) => {
    const on = fxPresetOn(x.fx, x.pr), c = CAT[x.fx]?.color || '#888';
    return `<div class="lb-tile lb-fx${on ? ' used sel' : ''}" role="button" tabindex="0" data-lp-fx="${x.i}" title="${esc(x.name)} · ${esc(x.desc)}">
      <div class="lb-art"><span class="la la-stomp" style="--c:${c};--ink:#0b0b0c"><i class="led"></i><span class="lk"><i></i><i></i><i></i></span><em>${esc(x.name)}</em><i class="fsw"></i></span></div>
      ${on ? `<span class="lb-in">${icon('check')}Sonando</span>` : ''}
      <b>${esc(x.name)}</b><small>${esc(x.desc)}</small></div>`;
  };
  const tile = (x) => {
    if (x.fx) return fxTile(x);
    const slot = usedKey(x), fav = favs.has(x.kind + x.key);
    const isTarget = slot && slot === target;
    const sub = [x.kind === 'ir' ? (cabSize(x.name) > 1 ? `Gabinete ${cabSize(x.name)}x12` : 'IR de gabinete') : (libTypeName(x) || TONE_TXT[x.tone] || GEAR_TXT[x.gearType] || 'Modelo NAM'), x.author ? 'de ' + x.author : ''].filter(Boolean).join(' · ');
    const where = slot ? (slot === 'cab' ? 'En el gabinete' : BLOCKS.find((b) => b.id === slot).name) : '';
    return `<div class="lb-tile${slot ? ' used' : ''}${isTarget ? ' sel' : ''}" role="button" tabindex="0" draggable="${laptop}" data-key="${x.key}" data-kind="${x.kind}" data-name="${esc(x.name)}" data-group="${libGroup(x)}" title="${esc(x.name)}${x.gear ? ' · ' + esc(x.gear) : ''}">
      <div class="lb-art">${libArt(x, LIB.tab)}</div>
      <button type="button" class="lb-star${fav ? ' on' : ''}" data-lp-star title="${fav ? 'Quitar de favoritos' : 'Añadir a favoritos'}" aria-label="Favorito" aria-pressed="${fav}">${icon('star')}</button>
      <button type="button" class="lb-del" data-lp-del title="Quitar de la biblioteca" aria-label="Quitar de la biblioteca">${icon('trash')}</button>
      ${LIB.tab === 'pedal' && laptop ? `<button type="button" class="lb-add" data-lp-add title="Añadir como pedal nuevo" aria-label="Añadir como pedal nuevo">${icon('plus')}</button>` : ''}
      ${where ? `<span class="lb-in">${icon('check')}${esc(where)}</span>` : ''}
      <b>${esc(shortName({ name: x.name }))}</b><small>${esc(sub)}</small></div>`;
  };
  const what = LIB.tab === 'ir' ? 'IR' : LIB.tab === 'amp' ? 'amplis' : 'pedales';
  const empty = LIB.loading ? 'Cargando…' : q || LIB.filt !== 'all' ? 'Nada coincide.' : `Aún no hay ${what}. Añádelos en «Añadir archivos» o descárgalos de TONE3000: lo que llegue a Descargas entra solo.`;
  const addHtml = `<div class="lb-import">
      <div class="lb-drop" data-lp-drop>${icon('download')}<b>Arrastra aquí tus archivos</b><span>Modelos NAM (.nam), IR de gabinete (.wav) o el ZIP que descargas de TONE3000. Puedes soltar varios a la vez.</span>
        <button type="button" class="btn btn-primary" data-lp-pick>${icon('folder')}Elegir archivos…</button></div>
      <div class="lb-import-more">
        <button type="button" class="lb-imp-row" data-lp-store><img class="t3k" src="t3k.svg" alt=""><span><b>Buscar en TONE3000</b><small>Miles de pedales, amplis e IR gratis. Lo que descargues entra solo en la biblioteca.</small></span></button>
        <button type="button" class="lb-imp-row" data-lp-folder>${icon('folder')}<span><b>Abrir la carpeta de sonidos</b><small>Documentos › CubeRig › Sonidos. También entra solo lo que llegue a tu carpeta Descargas.</small></span></button>
      </div></div>`;
  const grid = addTab ? addHtml : `<div class="lb-grid${items.length ? '' : ' none'}">${!items.length ? `<p class="lb-empty">${empty}</p>` : LIB.filt === 'all' && !q ? (LIB_TYPES[LIB.tab] || []).map(([t, l]) => { const g = items.filter((x) => typeOf(x) === t); return g.length ? `<h4 class="lb-sec">${l}<small>${g.length}</small></h4>${g.map(tile).join('')}` : ''; }).join('') : items.map(tile).join('')}</div>`;
  const searchHad = document.activeElement?.matches?.('.lb-search');
  p.innerHTML = `<aside class="lb-side"><div class="lb-title">${icon('library')}<b>Biblioteca</b></div>${side}</aside>
    <div class="lb-main">
      <div class="lb-bar">
        <label class="lb-search-wrap">${icon('search')}<input type="search" class="lb-search"${addTab ? ' disabled' : ''} placeholder="Buscar por nombre, equipo o autor" value="${esc(LIB.q)}" aria-label="Buscar en la biblioteca"></label>
        ${fxTab || addTab ? '' : `<div class="seg lb-sort" role="group" aria-label="Orden"><button type="button" class="${LIB.sort === 'recent' ? 'on' : ''}" data-lp-sort="recent">Recientes</button><button type="button" class="${LIB.sort === 'az' ? 'on' : ''}" data-lp-sort="az">A–Z</button></div>`}
        <span class="lb-target">${addTab ? '' : esc(libTargetText())}</span>
        ${addTab ? '' : `<button type="button" class="btn btn-text lb-addbtn" data-lp-tab="add" title="Subir archivos o descargar de TONE3000">${icon('plus')}Añadir</button>`}
        <button type="button" class="rp-x" data-lp-close aria-label="Cerrar la biblioteca">${icon('close')}</button>
      </div>
      ${grid}
    </div>`;
  if (searchHad) { const s = p.querySelector('.lb-search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
}
function useLibItem(x, opts = {}) {
  if (x.kind === 'ir') {
    if (S.mode === 'laptop') useIrKey(x.key, x.name);
    else window.dispatchEvent(new CustomEvent('cuberig:lib', { detail: { kind: 'ir', key: x.key, name: x.name } }));
    return;
  }
  if (opts.slot === 'amp' || (!opts.slot && x.group === 'amp')) useNamKey('amp', x.key, x.name);
  else placeNam(x.key, x.name, opts);
}
// Tocar una miniatura: va al bloque elegido (o al ampli / gabinete / un pedal nuevo).
function chooseLibItem(x) {
  if (x.kind === 'ir') { useLibItem(x); return; }
  const t = libTargetSlot();
  if (t === 'amp') useNamKey('amp', x.key, x.name);
  else if (t && isPedal(t)) placeNam(x.key, x.name, { slot: t });
  else placeNam(x.key, x.name);
}
// Con el buscador abierto, la categoría sigue al bloque elegido en la cadena.
function syncLibTab() {
  if (!LIB.open || S.mode !== 'laptop') return;
  const t = tabOfBlock(S.sel);
  if (t && t !== LIB.tab) { LIB.tab = t; LIB.filt = 'all'; }
  paintLib();
}
// El buscador empieza justo debajo de la cadena (nombres incluidos) y llega hasta la barra de abajo.
function fitLib() {
  const p = $('#lib-panel'); if (!p || p.hidden) return;
  const fx = [...document.querySelectorAll('#lt-board .fx, #board .fx')].filter((x) => x.offsetParent);
  const bar = [...document.querySelectorAll('.bar')].find((b) => b.offsetParent), bottom = bar && bar.offsetParent ? bar.getBoundingClientRect().top - 10 : innerHeight - 18;
  if (!fx.length) { p.style.top = ''; p.style.height = ''; p.style.bottom = ''; return; }
  const under = Math.max(...fx.map((x) => x.getBoundingClientRect().bottom)) + 10;
  const top = Math.min(Math.max(under, bottom - 470), bottom - 250);
  p.style.top = Math.round(top) + 'px'; p.style.bottom = 'auto'; p.style.height = Math.round(bottom - top) + 'px';
}
let libDrag = null;   // lo que se está arrastrando desde la biblioteca
export function openLib(v = !LIB.open, slot = null) {
  const p = $('#lib-panel'); if (!p) return;
  if (v && slot && S.mode === 'laptop') { S.sel = slot; paintChain(); renderDetail(); }
  LIB.open = v; p.hidden = !v; document.body.classList.toggle('lib-open', v);
  $('#btn-library')?.setAttribute('aria-expanded', v);
  if (v) {
    requestAnimationFrame(fitLib);
    if (S.mode === 'laptop') { const t = tabOfBlock(S.sel) || LIB.tab; if (t !== LIB.tab) { LIB.tab = t; LIB.filt = 'all'; } }
    paintLib(); refreshLib();
  }
}
function initLib() {
  const p = document.createElement('div');
  p.id = 'lib-panel'; p.className = 'lib-finder'; p.hidden = true; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Biblioteca');
  document.body.append(p);
  const item = (r) => ({ key: r.dataset.key, kind: r.dataset.kind, name: r.dataset.name, group: r.dataset.group });
  p.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-lp-close]')) { openLib(false); return; }
    if (t.closest('[data-lp-folder]')) { E?.openSounds?.(); return; }
    if (t.closest('[data-lp-store]')) { openStore(S.mode === 'laptop' ? (LIB.tab === 'ir' ? 'ir' : LIB.tab === 'amp' ? 'amp' : LIB.tab === 'add' ? 'home' : 'pedal') : 'ir'); return; }
    if (t.closest('[data-lp-pick]')) { pickFiles('.nam,.wav,.zip', importDropped); return; }
    const fx = t.closest('[data-lp-fx]'); if (fx) { applyFxPreset(LIB.tab, +fx.dataset.lpFx); return; }
    const tab = t.closest('[data-lp-tab]'); if (tab) { if (LIB.tab !== tab.dataset.lpTab) { LIB.tab = tab.dataset.lpTab; LIB.filt = 'all'; } paintLib(); return; }
    const fl = t.closest('[data-lp-filt]'); if (fl) { LIB.filt = fl.dataset.lpFilt; paintLib(); return; }
    const so = t.closest('[data-lp-sort]'); if (so) { LIB.sort = so.dataset.lpSort; paintLib(); return; }
    const r = t.closest('.lb-tile'); if (!r) return;
    const x = item(r);
    if (t.closest('[data-lp-star]')) {
      const it = LIB.list.find((y) => y.key === x.key && y.kind === x.kind); if (!it) return;
      it.star = !it.star; paintLib(); E?.libStar?.(x.kind, x.key, it.star); return;
    }
    if (t.closest('[data-lp-del]')) {
      if (!await confirmDialog({ icon: 'trash', title: 'Quitar de la biblioteca', text: `«${shortName({ name: x.name })}» deja de aparecer en la biblioteca. Las escenas que ya lo usan siguen sonando igual.`, ok: 'Quitar', danger: true })) return;
      await E.libRemove?.(x.kind, x.key); refreshLib(); return;
    }
    if (t.closest('[data-lp-add]')) { placeNam(x.key, x.name); return; }
    chooseLibItem(x);
  });
  p.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.lb-tile')) { e.preventDefault(); if (e.target.dataset.lpFx != null) applyFxPreset(LIB.tab, +e.target.dataset.lpFx); else chooseLibItem(item(e.target)); } });
  p.addEventListener('dragover', (e) => { const z = e.target.closest('[data-lp-drop]'); if (!z || !e.dataTransfer?.types?.includes('Files')) return; e.preventDefault(); z.classList.add('over'); });
  p.addEventListener('dragleave', (e) => { const z = e.target.closest('[data-lp-drop]'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('over'); });
  p.addEventListener('input', (e) => { if (!e.target.matches('.lb-search')) return; LIB.q = e.target.value; paintLib(); });
  p.addEventListener('dragstart', (e) => {
    const r = e.target.closest('.lb-tile'); if (!r || r.dataset.lpFx != null) { if (r) e.preventDefault(); return; }
    libDrag = item(r); e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/x-cuberig-lib', r.dataset.key);
    document.body.classList.add('lib-dragging');
  });
  p.addEventListener('dragend', () => { libDrag = null; document.body.classList.remove('lib-dragging'); document.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into')); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && LIB.open && !document.querySelector('.dlg')) openLib(false); });
  window.addEventListener('cuberig:libpanel', () => openLib());
  window.addEventListener('cuberig:mode', () => { if (LIB.open) paintLib(); });
  // Lo que llega de la tienda aparece al momento.
  E?.on((ev) => { if (ev.ev === 'store' && LIB.open) setTimeout(refreshLib, 300); });
}
// Dónde caería lo que se arrastra desde la biblioteca: dentro de un bloque (lo cambia) o entre dos (pedal nuevo).
function libTarget(e, chain) {
  if (!libDrag || S.mode !== 'laptop') return null;
  const b = e.target.closest('[data-fx]');
  if (libDrag.kind === 'ir') return b?.dataset.fx === 'cab' ? { into: b } : null;
  if (libDrag.group === 'amp') return b?.dataset.fx === 'amp' ? { into: b } : b && isPedal(b.dataset.fx) ? { into: b } : null;
  if (b && (isPedal(b.dataset.fx) || b.dataset.fx === 'amp')) {
    const r = b.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    if (x > 0.22 && x < 0.78) return { into: b };
  }
  // Entre bloques: el más cercano a la izquierda o derecha del puntero.
  const fx = [...chain.querySelectorAll('[data-fx]')].filter((x) => MOVABLE.includes(x.dataset.fx));
  if (!fx.length) return null;
  let best = null;
  for (const x of fx) { const r = x.getBoundingClientRect(), d = Math.abs(e.clientX - (r.left + r.width / 2)); if (!best || d < best.d) best = { b: x, d, after: e.clientX > r.left + r.width / 2 }; }
  return { b: best.b, after: best.after };
}
function onLibDrop(t) {
  const x = libDrag; if (!x || !t) return;
  if (t.into) {
    const id = t.into.dataset.fx;
    if (id === 'cab') useIrKey(x.key, x.name);
    else if (id === 'amp') useNamKey('amp', x.key, x.name);
    else placeNam(x.key, x.name, { slot: id });
    return;
  }
  const at = S.order.indexOf(t.b.dataset.fx) + (t.after ? 1 : 0);
  placeNam(x.key, x.name, { at });
}

// ── Control desde el móvil ──────────────────────────────────────────────
// Aspecto de la miniatura en el móvil: color del pedal (o panel del ampli) y nombre corto del equipo.
function remoteLook(id) {
  const m = S[id];
  if (isPedal(id)) { const l = PEDAL_LOOKS[pedalLook(m)] || {}; return { color: m ? l.color : null, ink: l.ink, title: m ? (m.meta?.gear || shortName(m)) : '' }; }
  if (id === 'amp') return { amp: ampLook(m), title: m ? (m.meta?.gear || shortName(m)) : '' };
  if (id === 'cab') return { title: m ? shortName(m) : '' };
  return null;
}
const blockName = (id) => (NAM_SLOTS.includes(id) || id === 'cab' ? S[id]?.name : '') || '';
export const laptopRemote = {
  state: () => ({
    running: S.running, starting: S.starting, engine: !!E, order: S.order, p: S.p, ranges: LT_RANGES,
    blocks: Object.fromEntries(BLOCKS.map((b) => [b.id, { name: b.name, loaded: b.id === 'input' || b.id === 'eq' || !!S[b.id], model: blockName(b.id), on: isOn(b), look: remoteLook(b.id) }])),
    meter: S.running ? { in: Math.round(S.meter.in), out: Math.round(S.meter.out), gate: !!S.meter.gate } : null,
    latency: S.running ? latencyText() : '',
    scenes: { active: S.sc.active, size: SCENE_N, names: S.sc.list.map((x) => x.name), footswitches: dev.fsWatch.running && dev.state.connected },
  }),
  apply(c) {
    if (c.t === 'lt.set' && LT_RANGES[c.k] && Number.isFinite(c.v)) {
      const [lo, hi] = LT_RANGES[c.k]; setP(c.k, Math.round(Math.min(hi, Math.max(lo, c.v)) * 2) / 2);
    } else if (c.t === 'lt.set' && LT_BOOLS.includes(c.k) && typeof c.v === 'boolean') {
      setP(c.k, c.v); paintChain();
    } else if (c.t === 'lt.order') setOrder(c.order);
    else if (c.t === 'lt.scene' && Number.isInteger(c.i)) { setScene(c.i, 'phone'); return; }
    else if (c.t === 'lt.bank' && (c.d === 1 || c.d === -1)) { if (banks() > 1) goBank(c.d); return; }
    else if (c.t === 'lt.power') { sv('cuberig.lt.autorun', !S.running); if (S.running) stopAudio(); else if (!S.starting) startAudio(); return; }
    else return;
    if (S.mode === 'laptop') schedulePaint();
  },
};
let paintQueued = false;
function schedulePaint() { if (paintQueued) return; paintQueued = true; requestAnimationFrame(() => { paintQueued = false; paintChain(); renderDetail(); }); }
function toggle(id) {
  const key = isPedal(id) ? id + 'On' : { input: 'gateOn', comp: 'compOn', amp: 'ampOn', cab: 'cabOn', mod: 'modOn', delay: 'delayOn', reverb: 'reverbOn' }[id]; if (!key) return;
  setP(key, !S.p[key]); paintChain(); if (S.sel === id) renderDetail(); paintLib();
}

// Aspecto en la vista «Pedales»: automático (según el nombre del modelo) o elegido a mano.
function lookChooser(slot0, m) {
  const slot = slot0 === 'amp' ? 'amp' : 'pedal';
  const list = slot === 'amp' ? AMP_LOOKS : PEDAL_LOOKS, auto = slot === 'amp' ? autoAmpLook(m) : autoPedalLook(m);
  const curL = m.look && list[m.look] ? m.look : '';
  const sw = (id, L) => `<button type="button" class="look-sw${curL === id ? ' on' : ''}" data-look="${id}" title="${esc(L.name)}" aria-label="${esc(L.name)}"><i class="sw-${slot} sw-${id}"${slot === 'pedal' ? ` style="--c:${L.color}"` : ''}></i></button>`;
  return `<div class="look-row"><span>Aspecto</span><button type="button" class="look-auto${curL ? '' : ' on'}" data-look="" title="Automático: ${esc(list[auto].name)}">Auto</button>${Object.entries(list).map(([id, L]) => sw(id, L)).join('')}</div>`;
}
function namPanel(slot) {
  const m = S[slot];
  const what = slot === 'amp' ? 'amplificador' : 'pedal';
  if (!m) {
    return `<div class="lt-drop" data-drop="${slot}"><b>${slot === 'amp' ? 'Sin ampli' : 'Hueco vacío'}</b><span>Elige ${slot === 'amp' ? 'un ampli' : 'un pedal'} en la biblioteca, o suelta aquí un archivo .nam.</span><button type="button" class="btn btn-primary" data-lib="${slot}">${icon('library')}Abrir la biblioteca</button></div>`;
  }
  const mt = m.meta || {};
  // Lo justo y en voz baja: qué es, cómo suena y cuánto pesa. El resto, en el título al pasar el ratón.
  const kind = { amp: 'Amplificador', pedal: 'Pedal', amp_cab: 'Ampli con gabinete', amp_pedal_cab: 'Equipo completo', preamp: 'Previo' }[mt.type] || (slot === 'amp' ? 'Amplificador' : 'Pedal');
  const tone = { clean: 'limpio', overdrive: 'overdrive', crunch: 'crunch', hi_gain: 'alta ganancia', fuzz: 'fuzz' }[mt.tone] || '';
  const sub = [kind + (tone ? ' ' + tone : ''), mt.author ? 'captura de ' + mt.author : ''].filter(Boolean).join(' · ');
  const facts = [m.trimDb != null ? `volumen igualado (${fmtDb(Math.round(m.trimDb * 10) / 10)})` : '', m.cpu != null ? `consumo ${m.cpu < 0.15 ? 'ligero' : m.cpu < 0.3 ? 'medio' : 'alto'} (${Math.round(m.cpu * 100)} %)` : '', mt.arch || ''].filter(Boolean);
  const fullRig = /cab/.test(mt.type || '');
  return `<div class="lt-model">
    <div class="lt-model-main">
      <div class="lt-model-head"><b title="${esc(m.name)}">${esc(shortName(m))}</b><span>${esc(sub)}</span></div>
      ${facts.length ? `<p class="lt-facts">${esc(facts.join(' · '))}</p>` : ''}
      ${fullRig && S.p.cabOn && S.cab ? '<p class="lt-warn">Este modelo ya incluye gabinete: apaga el bloque Cab para no sumar dos.</p>' : ''}
      ${slot === 'amp' ? cabWarn() : ''}
      ${lookChooser(slot, m)}
      <div class="lt-actions"><button type="button" class="btn btn-ghost" data-lib="${slot}">${icon('library')}Cambiar ${slot === 'amp' ? 'ampli' : 'pedal'}…</button><button type="button" class="btn btn-text" data-clear="${slot}">${icon('trash')}Quitar</button></div>
    </div>
    <div class="lt-model-side"><button type="button" class="onoff${isOn({ id: slot }) ? ' on' : ''}" data-onoff="${slot}">${isOn({ id: slot }) ? 'Encendido' : 'Apagado'}</button><div class="knobs" data-ref="knobs"></div></div>
  </div>`;
}

// Curva de la IR: las muestras se piden a la biblioteca la primera vez.
function cabGraph() {
  const key = S.cab?.key; if (!key) return '';
  const smp = irSamples.get(key);
  if (smp) return irGraph(smp);
  E?.libGet('ir', key).then((b64) => { if (b64) { irSamples.set(key, base64ToFloats(b64)); if (S.sel === 'cab' && S.cab?.key === key) renderDetail(); } });
  return '<div class="irph">Cargando la curva…</div>';
}

// Gabinete antes del ampli (con los dos encendidos y cargados): casi siempre es un descuido y suena apagado.
const cabFirst = () => S.cab && S.amp && S.p.cabOn && S.p.ampOn && S.order.indexOf('cab') < S.order.indexOf('amp');
const cabWarn = () => (cabFirst() ? '<p class="lt-warn">El Cab va antes que el Amp: normalmente va después. <button type="button" class="link" data-fixorder>Ponerlo después</button></p>' : '');
// Tap tempo del delay: el tiempo es la negra marcada por la subdivisión (corchea con puntillo = ¾ de negra).
const SUBS = [[1, 'Negra'], [0.75, 'Corchea con puntillo'], [0.5, 'Corchea']];
const TAP = { at: [] };
const bpmOf = () => Math.round(60000 / (S.p.delayMs / (S.p.delaySub || 1)));
function tapHtml() {
  return `<div class="tap-row"><button type="button" class="btn btn-ghost tap" data-tap title="Pulsa al ritmo de la canción (negras)">Tap</button><span class="tap-bpm"><b>${bpmOf()}</b> BPM</span>
    <div class="seg" role="group" aria-label="Subdivisión">${SUBS.map(([v, l]) => `<button type="button" class="chip${(S.p.delaySub || 1) === v ? ' on' : ''}" data-sub="${v}">${l}</button>`).join('')}</div></div>`;
}
function tapTempo() {
  const now = performance.now();
  TAP.at = TAP.at.filter((t) => now - t < 2500); TAP.at.push(now);
  if (TAP.at.length < 2) return;
  const gaps = TAP.at.slice(1).map((t, i) => t - TAP.at[i]).slice(-4);
  const q = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  setP('delayMs', Math.max(60, Math.min(1200, Math.round(q * (S.p.delaySub || 1)))));
  renderDetail();
}
function setSub(v) {
  const q = S.p.delayMs / (S.p.delaySub || 1);
  S.p.delaySub = v; setP('delayMs', Math.max(60, Math.min(1200, Math.round(q * v)))); renderDetail();
}
// Selector de tipo (modulación, delay, reverb): una fila de opciones encima de las perillas.
const typeHtml = (k, names) => `<div class="seg type-seg" role="group" aria-label="Tipo">${names.map((l, i) => `<button type="button" class="chip${(S.p[k] | 0) === i ? ' on' : ''}" data-type="${k}" data-v="${i}">${l}</button>`).join('')}</div>`;
function setType(k, v) {
  if ((S.p[k] | 0) === v) { const fx = k.replace('Type', ''); if (!S.p[fx + 'On']) toggle(fx); return; }
  if (k === 'modType') { const p = MOD_TYPES[v][1]; Object.assign(S.p, p); send({ cmd: 'set', ...p }); }
  setP(k, v);
  if (k === 'modType' && !S.p.modOn) toggle('mod');
  paintChain(); renderDetail();
}
// Vista «Pedales»: las perillas del bloque elegido van en un frontal de equipo (placa del ampli o del pedal),
// con su interruptor y su nombre a la izquierda, el rótulo encima de cada perilla y el valor en una ventanita.
const DARK_AMP = new Set(['metal']);
function faceplate(b, kEl) {
  const id = b.id, m = NAM_SLOTS.includes(id) ? S[id] : null;
  let cls = 'face-fx', color = catOf(id)?.color || '#8b9095', ink = '', title = b.name, sub = b.name;
  if (id === 'amp' && m) { const lk = ampLook(m); cls = 'face-amp amp-' + lk; if (DARK_AMP.has(lk)) ink = 'light'; title = m.meta?.gear || shortName(m); sub = 'Amplificador'; }
  else if (isPedal(id) && m) { const L = PEDAL_LOOKS[pedalLook(m)]; cls = 'face-ped'; color = L?.color || color; title = m.meta?.gear || shortName(m); sub = b.name; }
  else if (id === 'cab') { cls = 'face-dark'; ink = 'light'; title = S.cab?.name || 'Gabinete'; sub = 'Gabinete'; }
  else if (id === 'input' || id === 'out') { cls = 'face-dark'; ink = 'light'; title = id === 'out' ? 'Master' : 'Entrada y puerta'; sub = id === 'out' ? 'Salida' : 'Guitarra'; }
  else if (id === 'mod') title = MOD_TYPES[S.p.modType | 0][0];
  else if (id === 'delay') title = 'Delay ' + DELAY_TYPES[S.p.delayType | 0].toLowerCase();
  else if (id === 'reverb') title = 'Reverb ' + REVERB_TYPES[S.p.reverbType | 0].toLowerCase();
  else if (id === 'comp') title = 'Compresor';
  else if (id === 'eq') title = 'Ecualizador';
  const sw = id === 'eq' || id === 'out' ? '' : `<button type="button" class="face-sw${isOn(b) ? ' on' : ''}" data-onoff="${id}" aria-label="Encender o apagar ${esc(b.name)}" title="${isOn(b) ? 'Encendido' : 'Apagado'}"><i></i></button>`;
  const f = document.createElement('div');
  f.className = `face ${cls}${ink ? ' ink-' + ink : ''}${isOn(b) || !sw ? '' : ' off'}`;
  if (/face-(ped|fx)/.test(cls)) f.style.setProperty('--fc', color);
  f.innerHTML = `<div class="face-id">${sw}<b title="${esc(title)}">${esc(title)}</b><small>${esc(sub)}</small></div>`;
  kEl.replaceWith(f); f.append(kEl);
}
function renderDetail() {
  const d = $('#lt-detail'); if (!d) return;
  const b = BLOCKS.find((x) => x.id === S.sel);
  d.style.setProperty('--kc', catOf(b.id)?.color || '#f0b24a');
  let ctl = '';
  if (NAM_SLOTS.includes(b.id)) ctl = namPanel(b.id);
  else if (b.id === 'cab') {
    ctl = S.cab
      ? `<div class="irpanel"><div class="irpanel-main"><div class="irpanel-head"><div><b>${esc(S.cab.name)}</b><span>${Math.round(S.cab.ms)} ms · 48 kHz · volumen igualado</span></div></div>${cabWarn()}<div class="ir-row"><div class="ir-graph">${cabGraph()}</div><div class="knobs cab-knobs" data-ref="knobs"></div></div></div>
         <div class="irpanel-side"><button type="button" class="onoff${S.p.cabOn ? ' on' : ''}" data-onoff="cab">${S.p.cabOn ? 'Encendido' : 'Apagado'}</button><button type="button" class="btn btn-ghost" data-lib="cab">${icon('library')}Cambiar IR…</button><div class="lt-actions"><button type="button" class="btn btn-text" data-clear="cab">${icon('trash')}Quitar</button></div></div></div>`
      : `<div class="lt-drop" data-drop="cab"><b>Sin gabinete</b><span>Elige una IR en la biblioteca, o suelta aquí un archivo .wav.</span><button type="button" class="btn btn-primary" data-lib="cab">${icon('library')}Abrir la biblioteca</button></div>`;
  } else ctl = '<div class="knobs" data-ref="knobs"></div>';
  d.innerHTML = `<div class="detail-info"><small>Bloque</small><h2>${icon(catOf(b.id)?.icon || (b.id === 'out' ? 'out' : 'gate'))}${esc(b.name)}</h2><p>${esc(b.desc)}</p>
      ${b.id === 'input' ? `<button type="button" class="onoff${S.p.gateOn ? ' on' : ''}" data-onoff="input">${S.p.gateOn ? 'Puerta encendida' : 'Puerta apagada'}</button>` : ''}
      ${SWITCHED.includes(b.id) ? `<div class="info-row"><button type="button" class="onoff${S.p[b.id + 'On'] ? ' on' : ''}" data-onoff="${b.id}">${S.p[b.id + 'On'] ? 'Encendido' : 'Apagado'}</button>${FX_TABS.includes(b.id) ? `<button type="button" class="btn btn-text" data-lib="${b.id}">${icon('library')}Presets</button>` : ''}</div>` : ''}</div>
    <div class="detail-ctl">${ctl}</div>`;
  const kEl = d.querySelector('[data-ref="knobs"]');
  const add = (k, label, spec) => { const kb = knob({ label, spec, onInput: (v) => setP(k, v) }); kb.set(S.p[k]); kEl.append(kb.el); };
  const dB12 = { min: -12, max: 12, step: 0.5, def: 0, center: 0, fmt: fmtDb };
  const hz = (v) => (v >= 1000 ? fmtKhz(v / 1000) : Math.round(v) + ' Hz');
  if (isPedal(b.id) && kEl && S[b.id]) { add(b.id + 'Drive', 'Drive', { min: -12, max: 18, step: 0.5, def: 0, center: 0, fmt: fmtDb }); add(b.id + 'Tone', 'Tono', dB12); add(b.id + 'Mix', 'Mezcla', { min: 0, max: 100, step: 1, def: 100, fmt: fmtPct }); }
  if (b.id === 'amp' && kEl && S.amp) { add('ampDrive', 'Ganancia', { min: -12, max: 18, step: 0.5, def: 0, center: 0, fmt: fmtDb }); add('ampBass', 'Graves', dB12); add('ampMid', 'Medios', dB12); add('ampTreble', 'Agudos', dB12); add('ampPresence', 'Presencia', dB12); }
  if (NAM_SLOTS.includes(b.id) && kEl) add(b.id + 'Level', 'Nivel', dB12);
  if (b.id === 'cab' && kEl) { add('lowCut', 'Corte graves', { min: 20, max: 300, step: 5, def: 70, fmt: hz }); add('highCut', 'Corte agudos', { min: 3000, max: 16000, step: 100, def: 9500, fmt: hz }); add('cabLevel', 'Nivel', dB12); }
  if (b.id === 'input') {
    add('input', 'Entrada', { min: -24, max: 24, step: 0.5, def: 0, center: 0, fmt: fmtDb });
    add('gate', 'Umbral', { min: -96, max: -20, step: 1, def: -62, fmt: (v) => v + ' dB' });
    add('gateHold', 'Mantener', { min: 0, max: 1000, step: 5, def: 150, fmt: fmtMs });
    add('gateRelease', 'Cierre', { min: 10, max: 1000, step: 5, def: 150, fmt: fmtMs });
    add('gateRange', 'Atenuación', { min: -90, max: -6, step: 1, def: -80, fmt: (v) => v + ' dB' });
    kEl.insertAdjacentHTML('afterend', `<div class="tap-row"><button type="button" class="btn btn-ghost" data-noise${S.running && !NOISE.on ? '' : ' disabled'}>${icon('gate')}${NOISE.on ? 'Midiendo… no toques' : 'Medir ruido'}</button><button type="button" class="btn btn-ghost" data-scan${S.running && !SCAN.on && !NOISE.on ? '' : ' disabled'}>${icon('search')}${SCAN.on ? 'Analizando… no toques' : 'Analizar ruido'}</button><span class="note">${S.running ? 'Silencia las cuerdas: deja el umbral justo encima del ruido, en todas las escenas' : 'Enciende el audio para medir el ruido'}</span></div>${scanReport()}`);
  } else if (b.id === 'comp') {
    add('compSustain', 'Sustain', { min: 0, max: 100, step: 1, def: 40, fmt: fmtPct });
    add('compAttack', 'Ataque', { min: 1, max: 50, step: 1, def: 10, fmt: fmtMs });
    add('compBlend', 'Mezcla', { min: 0, max: 100, step: 1, def: 70, fmt: fmtPct });
    add('compLevel', 'Nivel', { min: -12, max: 12, step: 0.5, def: 0, center: 0, fmt: fmtDb });
    kEl.insertAdjacentHTML('afterend', '<div class="tap-row"><span class="note" data-ref="gr">Compresión: —</span></div>');
  } else if (b.id === 'out') {
    const kb = knob({ label: 'Master', spec: { min: -30, max: 18, step: 0.5, def: 0, center: 0, fmt: fmtDb }, onInput: setMaster }); kb.set(master); kEl.append(kb.el);
    const kt = knob({ label: 'Ganancia pedalera', spec: { min: -12, max: 30, step: 0.5, def: 0, center: 0, fmt: fmtDb }, onInput: setInTrim }); kt.set(inTrim); kEl.append(kt.el);
    kEl.insertAdjacentHTML('afterend', '<div class="tap-row"><span class="note">Para que la Cube Baby no tape a CubeRig: baja su perilla Volume (hacia las 9), sube «Ganancia pedalera» lo mismo que bajaste para que los amplis vuelvan a romper igual, y sube el Master. Su sonido propio queda muy por debajo; el limitador evita que sature.</span></div>');
  } else if (b.id === 'delay') {
    add('delayMs', 'Tiempo', { min: 60, max: 1200, step: 1, def: 380, fmt: fmtMs });
    add('delayFb', 'Repeticiones', { min: 0, max: 90, step: 1, def: 30, fmt: fmtPct });
    add('delayMix', 'Mezcla', { min: 0, max: 100, step: 1, def: 25, fmt: fmtPct });
    add('delayTone', 'Tono', { min: 1.5, max: 10, step: 0.1, def: 4.5, fmt: fmtKhz });
    add('delayLowCut', 'Corte graves', { min: 20, max: 800, step: 5, def: 150, fmt: hz });
    add('delayMod', 'Modulación', { min: 0, max: 100, step: 1, def: 20, fmt: fmtPct });
    add('delayRate', 'Velocidad', { min: 0.1, max: 5, step: 0.05, def: 0.55, fmt: (v) => String(Math.round(v * 100) / 100).replace('.', ',') + ' Hz' });
    add('delayDuck', 'Ducking', { min: 0, max: 100, step: 1, def: 0, fmt: fmtPct });
    kEl.insertAdjacentHTML('beforebegin', typeHtml('delayType', DELAY_TYPES));
    kEl.insertAdjacentHTML('afterend', tapHtml());
  } else if (b.id === 'mod') {
    const t = S.p.modType | 0;
    add('modRate', 'Velocidad', { min: 0.1, max: 10, step: 0.05, def: MOD_TYPES[t][1].modRate, fmt: fmtHz });
    add('modDepth', 'Profundidad', { min: 0, max: 100, step: 1, def: MOD_TYPES[t][1].modDepth, fmt: fmtPct });
    add('modMix', t >= 3 ? 'Intensidad' : 'Mezcla', { min: 0, max: 100, step: 1, def: MOD_TYPES[t][1].modMix, fmt: fmtPct });
    if (t === 1 || t === 2) add('modFb', 'Realimentación', { min: 0, max: 90, step: 1, def: MOD_TYPES[t][1].modFb, fmt: fmtPct });
    kEl.insertAdjacentHTML('beforebegin', typeHtml('modType', MOD_TYPES.map((x) => x[0])));
  } else if (b.id === 'reverb') {
    add('reverbDecay', 'Duración', { min: 0.5, max: 12, step: 0.1, def: 2.5, fmt: fmtS });
    add('reverbMix', 'Mezcla', { min: 0, max: 100, step: 1, def: 25, fmt: fmtPct });
    add('reverbPre', 'Pre-delay', { min: 0, max: 100, step: 1, def: 20, fmt: fmtMs });
    add('reverbTone', 'Tono', { min: 1.5, max: 12, step: 0.1, def: 6, fmt: fmtKhz });
    add('reverbMod', 'Modulación', { min: 0, max: 100, step: 1, def: 30, fmt: fmtPct });
    add('reverbShimmer', 'Shimmer', { min: 0, max: 100, step: 1, def: 0, fmt: fmtPct });
    add('reverbLowCut', 'Corte graves', { min: 20, max: 800, step: 5, def: 200, fmt: hz });
    add('reverbDuck', 'Ducking', { min: 0, max: 100, step: 1, def: 0, fmt: fmtPct });
    kEl.insertAdjacentHTML('beforebegin', typeHtml('reverbType', REVERB_TYPES));
  } else if (b.id === 'eq') {
    for (const [k, l] of [['bass', 'Graves'], ['lowMid', 'Barro'], ['mid', 'Medios'], ['highMid', 'Ataque'], ['treble', 'Agudos'], ['presence', 'Presencia'], ['air', 'Aire']]) add(k, l, dB12);
    add('volume', 'Volumen', { min: -40, max: 6, step: 0.5, def: -6, fmt: fmtDb });
  }
  if (kEl && document.body.classList.contains('view-real')) faceplate(b, kEl);
  d.querySelector('[data-fixorder]')?.addEventListener('click', () => { const o = S.order.filter((x) => x !== 'cab'); o.splice(o.indexOf('amp') + 1, 0, 'cab'); setOrder(o); renderDetail(); });
  d.querySelectorAll('[data-onoff]').forEach((x) => x.addEventListener('click', () => toggle(x.dataset.onoff)));
  d.querySelector('[data-tap]')?.addEventListener('pointerdown', tapTempo);
  d.querySelector('[data-noise]')?.addEventListener('click', measureNoise);
  d.querySelector('[data-scan]')?.addEventListener('click', scanNoise);
  d.querySelectorAll('[data-sub]').forEach((x) => x.addEventListener('click', () => setSub(+x.dataset.sub)));
  d.querySelectorAll('[data-type]').forEach((x) => x.addEventListener('click', () => setType(x.dataset.type, +x.dataset.v)));
  d.querySelectorAll('[data-lib]').forEach((x) => x.addEventListener('click', () => openLib(true, x.dataset.lib)));
  d.querySelectorAll('[data-store]').forEach((x) => x.addEventListener('click', () => openStore(x.dataset.store)));
  d.querySelectorAll('[data-look]').forEach((x) => x.addEventListener('click', () => {
    const slot = S.sel; if (!NAM_SLOTS.includes(slot) || !S[slot]) return;
    S[slot].look = x.dataset.look || null; saveScenes(); paintChain(); renderDetail();
  }));
  d.querySelectorAll('[data-load]').forEach((x) => x.addEventListener('click', () => {
    const s = x.dataset.load;
    if (s === 'cab') pickFile('.wav,audio/wav', loadCabFile); else pickFile('.nam', (f) => loadNamFile(s, f));
  }));
  d.querySelectorAll('[data-clear]').forEach((x) => x.addEventListener('click', () => {
    const s = x.dataset.clear;
    if (s === 'cab') { S.cab = null; send({ cmd: 'ir_clear' }); }
    else if (s === 'pedal2' || s === 'pedal3') { removePedal(s); return; }
    else { S[s] = null; send({ cmd: 'nam_clear', slot: s }); }
    saveScenes(); prune();
    paintChain(); renderDetail();
  }));
  d.querySelectorAll('[data-drop]').forEach((z) => {
    z.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.add('over'); });
    z.addEventListener('dragleave', () => z.classList.remove('over'));
    z.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.remove('over'); const fl = [...(e.dataTransfer.files || [])], f = fl[0]; if (!f) return; if (fl.length > 1 || /\.zip$/i.test(f.name)) { importDropped(fl); return; } if (z.dataset.drop === 'cab') loadCabFile(f); else loadNamFile(z.dataset.drop, f); });
  });
}

// ── Pestañas de escenas ──────────────────────────────────────────────────
function paintScenes() {
  const t = $('#lt-scenes'); if (!t) return;
  const fs = dev.fsWatch.running && dev.state.connected;
  const b = bankOf(S.sc.active), nb = banks(), from = b * SCENE_N;
  // Pestañas iguales a las de modo pedalera: la letra es el footswitch que la elige.
  const tabs = S.sc.list.slice(from, from + SCENE_N).map((x, j) => {
    const i = from + j, on = i === S.sc.active;
    return `<button type="button" role="tab" class="preset scene${on ? ' on' : ''}" data-scene="${i}" aria-selected="${on}" title="Doble clic para cambiar el nombre · en la pedalera: footswitch ${FS_LETTERS[j]}${on && nb > 1 ? ' (pisarlo otra vez pasa al banco siguiente)' : ''}"><b>${FS_LETTERS[j]}</b><span>${esc(x.name)}</span></button>`;
  }).join('');
  t.innerHTML = tabs;
  // Pestaña del banco, a la izquierda de las escenas: su número en grande, su color y un punto por banco.
  const bt = $('#lt-bank'), col = bankColor(b);
  $('#laptop')?.style.setProperty('--bk', col);
  if (bt) {
    const dots = nb > 1 && nb <= 8 ? `<span class="bk-dots">${Array.from({ length: nb }, (_, k) => `<i class="${k === b ? 'on' : ''}" style="--c:${bankColor(k)}"></i>`).join('')}</span>` : nb > 8 ? `<small>de ${nb}</small>` : '';
    bt.innerHTML = `<small>Banco</small><b>${b + 1}</b>${dots}`;
    bt.disabled = nb < 2;
    bt.title = nb > 1 ? 'Pasar al banco siguiente · en la pedalera: vuelve a pisar el footswitch de la escena activa' : 'Solo hay un banco: añade otro desde el menú de bancos (a la derecha)';
    bt.setAttribute('aria-label', `Banco ${b + 1} de ${nb}`);
    if (lastBank !== b) { if (lastBank != null) { bt.classList.remove('pulse'); void bt.offsetWidth; bt.classList.add('pulse'); } lastBank = b; }
  }
  const a = $('#lt-scene-actions');
  const others = S.sc.list.map((x, i) => (i === S.sc.active ? '' : `<button type="button" data-copy="${i}">${icon('copy')}<span>${sceneLabel(i)}</span>${isDefaultName(x.name) ? '' : `<small>${esc(x.name)}</small>`}</button>`)).join('');
  // Qué hacen los pies ahora: lo dice el indicador de arriba (paintFsMode), en los dos modos.
  a.innerHTML = `<div class="bank-nav" role="group" aria-label="Banco"><button type="button" data-bank="-1" aria-label="Banco anterior"${nb > 1 ? '' : ' disabled'}>${icon('chevL')}</button><span>Banco <b>${b + 1}</b> de ${nb}</span><button type="button" data-bank="1" aria-label="Banco siguiente"${nb > 1 ? '' : ' disabled'}>${icon('chevR')}</button></div>
    <div class="menu-wrap"><button type="button" class="btn btn-ghost btn-icon" data-act="copy" aria-haspopup="true" title="Bancos y copias de escenas" aria-label="Bancos y copias">${icon('bank')}</button>
    <div class="menu menu-icons" hidden><button type="button" data-bankop="add">${icon('plus')}<span>Añadir banco</span></button>${nb > 1 ? `<button type="button" class="danger" data-bankop="del">${icon('trash')}<span>Quitar el banco ${b + 1}</span></button>` : ''}<hr><p class="menu-label">Añadir banco de sonido</p>${SOUND_BANKS.map((d) => `<button type="button" data-bankop="${d.id}" title="Limpio, lead con ambiente y crunch · ${d.desc}">${icon('star')}<span>${d.title}</span><small>${d.desc}</small></button>`).join('')}${others ? `<hr><p class="menu-label">Copiar esta escena en</p><div class="menu-scroll">${others}</div>` : ''}</div></div>`;
}
let lastBank = null;
// Aviso grande al cambiar de escena (sobre todo con el pie: se ve desde lejos).
let sceneT = 0;
function showScene(why) {
  let el = $('#scene-flash');
  if (!el) { el = document.createElement('div'); el.id = 'scene-flash'; el.className = 'scene-flash'; el.setAttribute('aria-live', 'polite'); document.body.append(el); }
  const i = S.sc.active;
  const k = FS_LETTERS[i % SCENE_N], nb = banks();
  const top = why === 'footswitch' || why === 'bank' ? `Footswitch ${k}${nb > 1 ? ` · Banco ${bankOf(i) + 1}` : ''}` : nb > 1 ? `Banco ${bankOf(i) + 1}` : 'Escena';
  const j = (i % SCENE_N) + 1, nm = cur().name, extra = isDefaultName(nm) ? '' : ` · ${esc(nm)}`;
  el.style.setProperty('--bk', bankColor(bankOf(i)));
  // Al cambiar de banco lo grande es el banco; si no, la escena.
  const isBank = why === 'bank' && nb > 1;
  el.classList.toggle('bank', isBank);
  el.innerHTML = isBank ? `<small>Footswitch ${k} · Escena ${j}${extra}</small><b>Banco ${bankOf(i) + 1}</b>` : `<small>${top}</small><b>Escena ${j}${extra}</b>`;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  clearTimeout(sceneT); sceneT = setTimeout(() => el.classList.remove('show'), 1400);
}
function initScenes() {
  $('#lt-bank')?.addEventListener('click', () => { if (banks() > 1) goBank(1); });
  $('#lt-scenes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-scene]'); if (!b || b.querySelector('input')) return;
    setScene(+b.dataset.scene, 'click');
  });
  $('#lt-scenes').addEventListener('dblclick', (e) => {
    const b = e.target.closest('[data-scene]'); if (!b) return;
    const i = +b.dataset.scene, sp = b.querySelector('span');
    const inp = document.createElement('input'); inp.value = S.sc.list[i].name; inp.maxLength = 18;
    sp.replaceWith(inp); inp.focus(); inp.select();
    const done = (ok) => { if (ok && inp.value.trim()) { S.sc.list[i].name = inp.value.trim(); saveScenes(); } paintScenes(); };
    inp.addEventListener('keydown', (k) => { if (k.key === 'Enter') done(true); if (k.key === 'Escape') done(false); });
    inp.addEventListener('blur', () => done(true));
  });
  $('#lt-scene-actions').addEventListener('click', (e) => {
    const m = $('#lt-scene-actions .menu');
    const nav = e.target.closest('[data-bank]'); if (nav) { goBank(+nav.dataset.bank); return; }
    if (e.target.closest('[data-act="copy"]')) { m.hidden = !m.hidden; return; }
    const c = e.target.closest('[data-copy]'); if (c) { m.hidden = true; copyScene(S.sc.active, +c.dataset.copy); }
    const o = e.target.closest('[data-bankop]'); if (o) { m.hidden = true; if (o.dataset.bankop === 'add') addBank(); else if (o.dataset.bankop === 'del') removeBank(); else { const d = SOUND_BANKS.find((x) => x.id === o.dataset.bankop); if (d) addSoundBank(d); }  }
  });
  // Cualquier menú abierto se cierra al tocar fuera de él o con Escape.
  const closeMenus = (keep) => document.querySelectorAll('.menu:not([hidden]):not(.ctx-menu)').forEach((m) => { if (m.parentElement !== keep) m.hidden = true; });
  document.addEventListener('pointerdown', (e) => closeMenus(e.target.closest?.('.menu-wrap')));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(null); });
  // Footswitches de la pedalera → escenas (solo en modo portátil; en modo pedalera manda el firmware de la Cube Baby).
  dev.onDevice((e) => {
    // La pedalera volvió (USB desenchufado o apagada y encendida): Windows quitó y repuso su tarjeta de sonido y el
    // audio en marcha se quedó mudo sin avisar. Se reinicia solo (y vuelve a apagar su loopback, que se reinicia en 1).
    if (e.type === 'state' || e.type === 'reconnected') {
      const now = dev.state.connected;
      if (now && !pedalWasConnected && (S.running || S.starting)) restartAudioSoon();
      pedalWasConnected = now;
    }
    if (e.type === 'footswitch') onFootswitch(e);
    if (e.type === 'presetfs') onPresetFs(e);
    // B+C a la vez: la pedalera cambia de LIVE a PRESET. Las pisadas que se vieron no eran escenas: se deshacen.
    if (e.type === 'footswitch-combo') {
      const first = fsHist.find((h) => performance.now() - h.at < 900);
      if (S.mode === 'laptop' && first && first.before !== S.sc.active) setScene(first.before, 'click');
      fsHist.length = 0; fsPrev = null;
      if (e.keys === 'AB') toast('A+B: la pedalera entró en su modo de edición y ahí los pies no cambian escenas. Toca A+B otra vez para salir y luego B+C para PRESET.', true);
    }
    // Aquello no era una pisada sino un preset de la pedalera cargándose: se vuelve a la escena de antes.
    if (e.type === 'footswitch-revert') { if (S.mode === 'laptop' && fsPrev != null && fsPrev !== S.sc.active) setScene(fsPrev, 'click'); fsPrev = null; }
    if (e.type === 'state') { watchFs(); paintFsMode(); if (S.mode === 'laptop') paintScenes(); }
    if (e.type === 'presetmode') {
      paintFsMode();
      if (S.mode === 'laptop') paintScenes();
      if (e.on && S.mode === 'laptop') toast('Pedalera en PRESET: para el portátil déjala en LIVE (toca B+C a la vez)', true);
      else if (!e.on && S.mode === 'laptop') toast('Pedalera en LIVE: los pies cambian escenas y bancos');
      else if (S.mode !== 'laptop') toast(e.on ? 'Pedalera en modo PRESET: A, B y C cargan tus presets' : 'Pedalera en modo LIVE: A, B y C encienden y apagan efectos');
    }
  });
}

// Arrastrar un archivo a la ventana en modo portátil: .nam al bloque elegido (o al ampli), .wav al gabinete.
function onWindowDrop(e) {
  const fl = [...(e.dataTransfer?.files || [])], f = fl[0]; if (!f) return false;
  const z = e.target?.closest?.('[data-lp-drop]');
  if (z) { e.preventDefault(); z.classList.remove('over'); importDropped(fl); return true; }
  if (S.mode !== 'laptop') return false;
  e.preventDefault();
  if (fl.length > 1 || /\.zip$/i.test(f.name)) { importDropped(fl); return true; }
  if (/\.nam$/i.test(f.name)) loadNamFile(NAM_SLOTS.includes(S.sel) ? S.sel : 'amp', f);
  else if (/\.wav$/i.test(f.name)) loadCabFile(f);
  else toast('Arrastra un modelo .nam, una IR .wav o el ZIP de TONE3000', true);
  return true;
}
// ZIP o varios archivos a la vez: entran en la biblioteca y salen en la tarjeta de descargas para elegir dónde van.
export function importDropped(files) {
  const ok = [...files].filter((x) => /\.(nam|wav|zip)$/i.test(x.name));
  if (!ok.length) { toast('Solo se aceptan modelos .nam, IR .wav o un ZIP con ellos', true); return; }
  if (!E?.importFiles) { toast('No se pudieron importar los archivos', true); return; }
  E.importFiles(ok).catch((err) => toast('No se pudieron importar: ' + err.message, true));
}

// Vigilancia de footswitches: rápida en modo portátil (escenas); en modo pedalera más tranquila,
// solo para reflejar en pantalla las secciones y el preset que carga la pedalera.
const FS_PAUSE_PEDAL = 30;
const watchFs = () => dev.watchFootswitches(dev.state.connected, S.mode === 'laptop' ? dev.FS_PAUSE : FS_PAUSE_PEDAL);
let fsPrev = null;   // escena antes de la última pisada (por si hay que deshacerla)
// Modo portátil: cada pisada hace lo que diga el mapa de los pies. En modo pedalera no se hace nada aquí:
// la Cube Baby ya enciende y apaga sus secciones (LIVE) o carga sus presets (PRESET), y app.js lo refleja.
function onFootswitch(e) {
  if (S.mode !== 'laptop') return;
  fsHist.push({ at: performance.now(), before: S.sc.active }); if (fsHist.length > 4) fsHist.shift();
  fsPrev = S.sc.active; fsAction(e.fs); e.scene = sceneLabel(S.sc.active);
}

export function fsAction(k) {
  const a = fsMap[k] || 'none', i = S.sc.active, b = bankOf(i), n = banks(), tot = S.sc.list.length;
  const m = /^scene(\d)$/.exec(a);
  // Con el afinador abierto, cualquier pie lo cierra y no hace nada más.
  if (TUN.on) { toggleTuner(); return; }
  if (m && +m[1] === i % SCENE_N) { runFsAction(fsMap.re[k] || 'none', i, b, n, tot); return; }
  runFsAction(a, i, b, n, tot);
}
function runFsAction(a, i, b, n, tot) {
  const m = /^scene(\d)$/.exec(a);
  if (m) setScene(b * SCENE_N + +m[1], 'footswitch');
  else if (a === 'sceneNext' || a === 'scenePrev') setScene(((i + (a === 'sceneNext' ? 1 : -1)) % tot + tot) % tot, 'footswitch');
  else if (a === 'bankNext' || a === 'bankPrev') { if (n > 1) goBank(a === 'bankNext' ? 1 : -1); }
  else if (a === 'tuner') toggleTuner();
}
// En PRESET con el modo portátil no se mueve nada (la pedalera debe ir en LIVE); en modo pedalera
// la pestaña del preset la sigue app.js.
// Cómo se abre el afinador desde la pedalera (según el mapa de los pies).
function tunerFsHint() {
  const k = FS_LETTERS.find((x) => fsMap[x] === 'tuner'); if (k) return ` · en la pedalera: pisa ${k}`;
  const r = FS_LETTERS.find((x) => fsMap.re[x] === 'tuner'); return r ? ` · en la pedalera: repisa ${r}` : '';
}
function onPresetFs() { if (S.mode === 'laptop') fsPrev = null; }
const fsHist = [];   // escena de antes de cada pisada reciente (para deshacer un B+C)

// ── Qué hacen los pies ahora (indicador de arriba, en los dos modos) ─────
// La pedalera tiene su propio modo: LIVE (cada footswitch enciende y apaga una sección) o PRESET
// (cada footswitch carga un preset). Se cambia con B+C. Combinado con el modo de CubeRig da 4 casos.
function fsModeInfo() {
  const known = dev.fsWatch.modeKnown, pm = dev.fsWatch.presetMode, laptop = S.mode === 'laptop';
  if (!known) return { cls: 'unknown', tag: 'LIVE o PRESET', txt: 'Pisa un footswitch para detectarlo' };
  if (laptop) return pm ? { cls: 'is-preset', tag: 'PRESET', txt: 'Pies: escenas A, B y C' } : { cls: 'is-live', tag: 'LIVE', txt: 'Pies: escenas y bancos' };
  return pm ? { cls: 'is-preset', tag: 'PRESET', txt: 'Pies: cambian de preset (A, B, C)' } : { cls: 'is-live', tag: 'LIVE', txt: 'Pies: encienden y apagan efectos' };
}
export function paintFsMode() {
  const b = $('#fs-mode'), h = $('#fs-help'); if (!b) return;
  b.hidden = !dev.state.connected;
  if (b.hidden) { if (h) h.hidden = true; return; }
  const m = fsModeInfo();
  b.className = 'fs-mode ' + m.cls;
  const on = (k) => (m.cls.split(' ')[0] === k ? ' on' : '');
  b.title = m.txt + ' · pulsa para ver todos los comandos';
  b.setAttribute('aria-label', 'Modo de la pedalera: ' + (m.cls === 'unknown' ? 'sin detectar' : m.tag) + '. ' + m.txt);
  b.innerHTML = `<span class="fs-seg"><span class="fs-opt fs-l${on('is-live')}">LIVE</span><span class="fs-opt fs-p${on('is-preset')}">PRESET</span></span><span class="fs-txt">${m.txt}</span>${icon('chevD')}`;
  if (h && !h.hidden) paintFsHelp();
}
function paintFsHelp() {
  const h = $('#fs-help'); if (!h) return;
  const known = dev.fsWatch.modeKnown, pm = dev.fsWatch.presetMode, laptop = S.mode === 'laptop';
  const here = (l, p) => (known && laptop === l && pm === p ? ' here' : '');
  const row = (k, t) => `<li><kbd>${k}</kbd><span>${t}</span></li>`;
  const opts = (v, re) => FS_ACTIONS.filter(([id]) => !re || !/^scene\d$/.test(id)).map(([id, l]) => `<option value="${id}"${id === v ? ' selected' : ''}>${l}</option>`).join('');
  const map = `<section class="fh-map${laptop ? ' here' : ''}"><h4>Qué hace cada pie en modo Portátil <span>con la pedalera en <b class="t-live">LIVE</b></span></h4>
      <p class="fh-sub">Al pisar</p>
      <div class="fh-maprows">${FS_LETTERS.map((k) => `<label class="fh-maprow"><kbd>${k}</kbd><select data-fsmap="${k}" aria-label="Footswitch ${k} al pisar">${opts(fsMap[k])}</select></label>`).join('')}</div>
      <p class="fh-sub">Al repisar la escena que ya suena</p>
      <div class="fh-maprows">${FS_LETTERS.map((k) => `<label class="fh-maprow"><kbd>${k}</kbd><select data-fsre="${k}" aria-label="Footswitch ${k} al repisar">${opts(fsMap.re[k], true)}</select></label>`).join('')}</div>
      <p class="fh-note">C también enciende el ampli interno de la Cube Baby y puede notarse en el sonido; A y B no, con los presets limpios guardados. Si C te molesta, déjalo en «Nada» y usa A y B (por ejemplo escena siguiente y banco siguiente).</p>
      <div class="fh-clean"><p>¿Oyes delay, reverb o el ampli de la Cube Baby aunque estén apagados en CubeRig? Son los de sus propios presets: guarda en ella presets limpios.</p><button type="button" class="btn btn-ghost" data-neutral>${icon('save')}Guardar presets limpios en la pedalera</button></div></section>`;
  // Modo Pedalera: los pies los gobierna la Cube Baby (igual que sin CubeRig); CubeRig solo lo refleja.
  const pedal = `<section class="fh-ped${laptop ? '' : ' here'}"><h4>Qué hace cada pie en modo Pedalera</h4>
    <p class="fh-intro">Suena la Cube Baby y los pies los gobierna ella. Tiene dos modos propios que se cambian pisando <span class="nw"><kbd>B</kbd>+<kbd>C</kbd></span> a la vez; al enchufarla arranca en <b>LIVE</b>. El modo de CubeRig (Pedalera o Portátil) se cambia arriba a la izquierda.</p>
    <div class="fh-grid">
      <section class="fh-card${here(false, false)}"><h4>En <b class="t-live">LIVE</b> · efectos del preset que suena</h4><ul>${row('A', 'IR CAB y reverb')}${row('B', 'Delay y modulación')}${row('C', 'Drive (el ampli)')}${row('B+C', 'Pasa a PRESET')}</ul></section>
      <section class="fh-card${here(false, true)}"><h4>En <b class="t-preset">PRESET</b> · cambiar de preset</h4><ul>${row('A B C', 'Cargan tus presets A, B y C')}${row('Repisar', 'Apaga el preset; otra pisada lo vuelve a cargar')}${row('B+C', 'Vuelve a LIVE')}</ul></section>
    </div></section>`;
  h.innerHTML = laptop ? map + pedal : pedal + map;
}
function initFsMode() {
  const b = $('#fs-mode'), h = $('#fs-help'); if (!b || !h) return;
  const show = (v) => { h.hidden = !v; b.setAttribute('aria-expanded', v); if (v) paintFsHelp(); };
  b.addEventListener('click', (e) => { e.stopPropagation(); show(h.hidden); });
  h.addEventListener('click', (e) => { if (e.target.closest('[data-neutral]')) { show(false); window.dispatchEvent(new CustomEvent('cuberig:neutral')); } });
  h.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-fsmap], [data-fsre]'); if (!sel) return;
    if (sel.dataset.fsmap) fsMap[sel.dataset.fsmap] = sel.value; else fsMap.re[sel.dataset.fsre] = sel.value;
    sv('cuberig.fsmap', fsMap);
  });
  document.addEventListener('click', (e) => { if (!h.hidden && !e.target.closest('.fs-wrap, .cs-pop')) show(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !h.hidden) show(false); });
  paintFsMode();
}

// ── Afinador (modo portátil) ─────────────────────────────────────────────
// Lo calcula el motor con la entrada de la guitarra y silencia la salida mientras está abierto.
const TUN = { on: false, hz: 0, last: 0, hist: [] };
const NOTE_EN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_ES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
export function toggleTuner(v = !TUN.on) {
  if (v && !E) { toast('El afinador necesita el motor de audio, que no está disponible', true); return; }
  if (v && S.mode !== 'laptop') return;
  TUN.on = v; TUN.hz = 0; TUN.hist = [];
  window.dispatchEvent(new CustomEvent('cuberig:tuner', { detail: v }));
  if (v) { if (S.running) send({ cmd: 'tuner', on: true }); else if (!S.starting) startAudio(); }
  else if (S.running) send({ cmd: 'tuner', on: false });
  paintTuner(); paintTop();
}
function onTuner(ev) {
  if (!TUN.on || 'on' in ev) return;
  const now = performance.now();
  if (ev.hz > 0 && ev.clarity > 0.85 && ev.db > -58) {
    TUN.hist.push(ev.hz); if (TUN.hist.length > 5) TUN.hist.shift();
    TUN.hz = [...TUN.hist].sort((a, b) => a - b)[TUN.hist.length >> 1]; TUN.last = now;
  } else if (now - TUN.last > 700) { TUN.hz = 0; TUN.hist = []; }
  paintTunerValue();
}
function paintTuner() {
  let el = $('#tuner');
  if (!TUN.on) { if (el) el.hidden = true; return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'tuner'; el.className = 'tuner'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Afinador');
    const ticks = Array.from({ length: 11 }, (_, k) => `<i class="tn-tick${k === 5 ? ' mid' : ''}" style="left:${k * 10}%"></i>`).join('');
    el.innerHTML = `<div class="tn-box">
      <div class="tn-head">${icon('tuner')}<b>Afinador</b><small>La salida queda en silencio mientras afinas</small><button type="button" class="rp-x" data-tn-close aria-label="Cerrar el afinador">${icon('close')}</button></div>
      <div class="tn-note"><b data-tn-note>–</b><small data-tn-sol></small></div>
      <div class="tn-scale">${ticks}<span class="tn-lbl l">−50</span><span class="tn-lbl r">+50</span><i class="tn-needle"></i></div>
      <div class="tn-read"><span data-tn-cents></span><span data-tn-hz></span></div>
      <p class="tn-hint">Toca una cuerda al aire. En la pedalera: pisa cualquier pie para cerrarlo.</p>
    </div>`;
    el.addEventListener('click', (e) => { if (e.target.closest('[data-tn-close]') || e.target === el) toggleTuner(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && TUN.on) toggleTuner(false); });
    document.body.append(el);
  }
  el.hidden = false;
  paintTunerValue();
}
function paintTunerValue() {
  const el = $('#tuner'); if (!el || el.hidden) return;
  const box = el.querySelector('.tn-box'), q = (s) => el.querySelector(s);
  if (!S.running) { box.className = 'tn-box wait'; q('[data-tn-note]').textContent = '–'; q('[data-tn-sol]').textContent = S.starting ? 'Encendiendo el audio…' : 'Enciende el audio'; q('[data-tn-cents]').textContent = ''; q('[data-tn-hz]').textContent = ''; return; }
  if (!TUN.hz) { box.className = 'tn-box idle'; q('[data-tn-note]').textContent = '–'; q('[data-tn-sol]').textContent = 'Esperando una nota'; q('[data-tn-cents]').textContent = ''; q('[data-tn-hz]').textContent = ''; return; }
  const m = 12 * Math.log2(TUN.hz / 440) + 69, n = Math.round(m), c = Math.round((m - n) * 100);
  const k = ((n % 12) + 12) % 12, ok = Math.abs(c) <= 3;
  box.className = 'tn-box ' + (ok ? 'ok' : Math.abs(c) <= 15 ? 'near' : 'far');
  q('[data-tn-note]').innerHTML = `${NOTE_EN[k]}<sub>${Math.floor(n / 12) - 1}</sub>`;
  q('[data-tn-sol]').textContent = NOTE_ES[k];
  q('.tn-needle').style.left = `${50 + Math.max(-50, Math.min(50, c))}%`;
  q('[data-tn-cents]').textContent = ok ? 'Afinada' : c < 0 ? `${-c} cents bajo · sube` : `${c} cents alto · baja`;
  q('[data-tn-hz]').textContent = `${TUN.hz.toFixed(1)} Hz`;
}

export function setMode(mode) {
  if (mode !== 'laptop' && TUN.on) toggleTuner(false);
  S.mode = mode; sv('cuberig.mode', mode);
  document.body.classList.toggle('mode-laptop', mode === 'laptop');
  document.querySelectorAll('[data-mode]').forEach((b) => { b.classList.toggle('on', b.dataset.mode === mode); b.setAttribute('aria-selected', b.dataset.mode === mode); });
  watchFs();
  window.dispatchEvent(new CustomEvent('cuberig:mode', { detail: mode }));
  if (DL.items.length) paintDownloads();
  paintFsMode();
  if (mode === 'laptop') { if (E) send({ cmd: 'devices' }); paintTop(); paintScenes(); paintChain(); renderDetail(); }
}

export function initLaptop({ toast: t }) {
  toastFn = t;
  initFsMode();
  $('#lt-chain').addEventListener('click', (e) => {
    const tg = e.target.closest('[data-toggle]');
    if (tg) { e.stopPropagation(); toggle(tg.dataset.toggle); return; }
    // «In»: abre el bloque Entrada (nivel de la guitarra en esta escena y puerta), como «Out» abre el master.
    if (e.target.closest('[data-meter="in"]')) { S.sel = 'input'; paintChain(); renderDetail(); syncLibTab(); return; }
    const b = e.target.closest('[data-fx]'); if (!b) return;
    const id = b.dataset.fx;
    S.sel = id; paintChain(); renderDetail();
    // Hueco vacío (pedal, ampli o gabinete): directamente a la biblioteca para elegir qué poner.
    if (!LIB.open && ((NAM_SLOTS.includes(id) && !S[id]) || (id === 'cab' && !S.cab))) openLib(true, id); else syncLibTab();
  });
  initDrag($('#lt-chain'));
  $('#lt-chain').addEventListener('contextmenu', chainMenu);
  initLib();
  initScenes();
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  window.addEventListener('drop', (e) => { if (onWindowDrop(e)) e.stopImmediatePropagation(); }, true);
  window.addEventListener('resize', () => requestAnimationFrame(() => { drawCables(); fitLib(); }));
  window.addEventListener('cuberig:view', () => { if (S.mode === 'laptop') { paintChain(); renderDetail(); } });
  new ResizeObserver(() => requestAnimationFrame(drawCables)).observe($('#lt-board'));
  if (!E) { S.engineOk = false; }
  else send({ cmd: 'devices' });   // arranca el motor (y con «ready» se le pasan ajustes y modelos)
  setMode(S.mode);
  // Al cerrar la ventana: deja el loopback de la pedalera como estaba.
  window.addEventListener('beforeunload', () => { if (S.running && S.loopbackWas) loopback(true); });
}
