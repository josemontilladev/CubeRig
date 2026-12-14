// Bancos de sonido de CubeRig (modo portátil): datos puros, sin DOM.
// Los usa laptop.js para crear los bancos y scripts/tune para afinarlos midiendo con el motor.
// Cada escena: amp/pedal/cab = lista de nombres a buscar en la biblioteca (el primero que exista).
import { TUNE } from './banksTune.js';

export const DEF_P = { input: 0, gate: -62, gateOn: true, gateHold: 150, gateRelease: 150, gateRange: -80,
  compOn: false, compSustain: 40, compAttack: 10, compLevel: 0, compBlend: 70, lowCut: 70, highCut: 9500,
  pedalDrive: 0, pedal2Drive: 0, pedal3Drive: 0, pedalTone: 0, pedal2Tone: 0, pedal3Tone: 0,
  ampDrive: 0, ampBass: 0, ampMid: 0, ampTreble: 0, ampPresence: 0, cabLevel: 0, lowMid: 0, highMid: 0, air: 0,
  delayLowCut: 150, delayDuck: 0, delayRate: 0.55, reverbLowCut: 200, reverbDuck: 0, reverbMod: 30, reverbShimmer: 0, pedalMix: 100, pedal2Mix: 100, pedal3Mix: 100, pedalOn: true, ampOn: true, cabOn: true, bass: 0, mid: 0, treble: 0, presence: 0, volume: -6, pedalLevel: 0, ampLevel: 0, pedal2On: true, pedal3On: true, pedal2Level: 0, pedal3Level: 0,
  delayOn: false, delayMs: 380, delayFb: 30, delayMix: 25, delayTone: 4.5, delayMod: 20, delaySub: 0.75,
  reverbOn: false, reverbDecay: 2.5, reverbMix: 25, reverbPre: 20, reverbTone: 6,
  modOn: false, modType: 0, modRate: 0.8, modDepth: 45, modMix: 50, modFb: 0, delayType: 0, reverbType: 0 };

// Banco Worship: clean con ambiente, lead con mucho delay y reverb, y overdrive, con lo que haya en la biblioteca.
export const WORSHIP = [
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
export const CLEAN_PAD = { input: -12, ampLevel: 8 };
// Bancos de sonido: cada uno con un limpio, un lead con ambiente y un crunch, afinados con el analizador
// (graves contenidos, brillo en 2–4 kHz y volúmenes igualados: el lead sale unos 2,5 dB por encima).
export const SOUND_BANKS0 = [
  { id: 'worship', title: 'Worship', desc: 'Twin y JCM900', scenes: WORSHIP },
  { id: 'ac30', title: 'AC30 brillante', desc: 'chime británico', scenes: [
    // Ninguna captura de AC30 es limpia (todas saturan): el DC-30 limpio es la misma escuela (clase A, chime).
    { name: 'AC30 clean', amp: ['match dc-30 clean bri', 'twin reverb · vibrato brillante'], pedal: null, cab: false, p: { ...WORSHIP[0].p, ...CLEAN_PAD, treble: -1, presence: 2, air: 3, highMid: 0, volume: -7.5, lowMid: -3 } },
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
  // ── 0.5.3: diez bancos más (A clean · B lead · C crunch). Cortes y volúmenes los fija scripts/tune.mjs. ──
  { id: 'tweed', title: 'Tweed americano', desc: 'Twin, Magnatone y tweed', scenes: [
    { name: 'Tweed clean', amp: ['twin reverb · vibrato brillante'], pedal: null, cab: ['deluxe reverb 1x12', 'us deluxe 64 · p12n'], p: { ...WORSHIP[0].p } },
    { name: 'Tweed lead', amp: ['magnatone 59 · empujado con ts9', 'magnatone 59 · empujado'], pedal: null, cab: ['tweed 59 · p10n', 'deluxe reverb 1x12 · b'], p: { ...WORSHIP[1].p } },
    { name: 'Tweed crunch', amp: ['mark v · tweed al romper'], pedal: ['bluesbreaker · boost'], cab: ['tweed 59 · p10n'], p: { ...WORSHIP[2].p } },
  ] },
  { id: 'ac15', title: 'AC15 chime', desc: 'campanas británicas', scenes: [
    { name: 'AC15 clean', amp: ['twin reverb · vibrato brillante'], pedal: null, cab: ['a30 64 · g12', 'ac30 6 2x12'], p: { ...WORSHIP[0].p } },
    { name: 'AC15 lead', amp: ['ac15 · top boost'], pedal: ['klon centaur'], cab: ['ac30 2x12 · b'], p: { ...WORSHIP[1].p } },
    { name: 'AC15 crunch', amp: ['ac15 · jonar 3'], pedal: ['ts mini · a medias'], cab: ['ac30 6 2x12'], p: { ...WORSHIP[2].p } },
  ] },
  { id: 'brit', title: 'Británico', desc: 'JCM2000 y King of Tone', scenes: [
    { name: 'Británico clean', amp: ['jcm2000 · clean'], pedal: null, cab: ['1960 · 4x12 sm57 al borde', '1960a · 4x12'], p: { ...WORSHIP[0].p } },
    { name: 'Británico lead', amp: ['jcm2000 · lead g6'], pedal: ['king of tone · boost limpio'], cab: ['1960b 4x12'], p: { ...WORSHIP[1].p } },
    { name: 'Británico crunch', amp: ['jcm2000 · crunch'], pedal: ['king of tone · overdrive'], cab: ['jtm 4x12'], p: { ...WORSHIP[2].p } },
  ] },
  { id: 'jvm', title: 'JVM', desc: 'verde, naranja y OD1', scenes: [
    { name: 'JVM clean', amp: ['jvm · clean verde'], pedal: null, cab: ['tm412 · 4x12 v30'], p: { ...WORSHIP[0].p } },
    { name: 'JVM lead', amp: ['jvm · od1 verde'], pedal: ['sd-1'], cab: ['tm412 · 4x12 v30'], p: { ...WORSHIP[1].p } },
    { name: 'JVM crunch', amp: ['jvm · crunch naranja'], pedal: null, cab: ['tm412 · 4x12 greenback'], p: { ...WORSHIP[2].p } },
  ] },
  { id: 'kingkong', title: 'King Kong', desc: 'Broadcast y canal 2', scenes: [
    { name: 'King Kong clean', amp: ['king kong · canal 1 (60s)'], pedal: null, cab: ['bognar 1x12 · toma b', '212 bognar'], p: { ...WORSHIP[0].p } },
    { name: 'King Kong lead', amp: ['king kong · canal 2, solo'], pedal: ['timmy · medio'], cab: ['bognar 4x12'], p: { ...WORSHIP[1].p } },
    { name: 'King Kong crunch', amp: ['king kong · canal 2 (70s)'], pedal: null, cab: ['212 bognar'], p: { ...WORSHIP[2].p } },
  ] },
  { id: 'mesa', title: 'Mesa clásico', desc: 'Mark III, IV y V', scenes: [
    { name: 'Mesa clean', amp: ['mark v · clean grueso'], pedal: null, cab: ['mesa · c414'], p: { ...WORSHIP[0].p } },
    { name: 'Mesa lead', amp: ['mark iv · lead'], pedal: ['ts9'], cab: ['mesa ex 4x12'], p: { ...WORSHIP[1].p } },
    { name: 'Mesa crunch', amp: ['mark iii · azul (crunch)'], pedal: null, cab: ['cali 90s · v30'], p: { ...WORSHIP[2].p } },
  ] },
  { id: 'rock', title: 'Rock moderno', desc: 'Suhr y Splawn', scenes: [
    { name: 'Rock clean', amp: ['jvm · limpio (con gabinete)'], pedal: null, cab: false, p: { ...WORSHIP[0].p } },
    { name: 'Rock lead', amp: ['splawn pro mod · marcha 2'], pedal: ['precision drive'], cab: ['ml best ir', 'friedman 4x12'], p: { ...WORSHIP[1].p } },
    { name: 'Rock crunch', amp: ['suhr rl · media ganancia'], pedal: null, cab: ['friedman 4x12'], p: { ...WORSHIP[2].p } },
  ] },
  { id: 'fuzz', title: 'Fuzz y Twin', desc: 'Big Muff y Fuzz Face', scenes: [
    { name: 'Fuzz clean', amp: ['twin reverb · normal brillante'], pedal: null, cab: ['super reverb 4x10'], p: { ...WORSHIP[0].p } },
    { name: 'Fuzz lead', amp: ['twin reverb · vibrato brillante'], pedal: ['big muff · tono medio'], cab: ['super reverb 4x10'], p: { ...WORSHIP[1].p } },
    { name: 'Fuzz crunch', amp: ['twin reverb · normal brillante'], pedal: ['fuzz face germanio · medio'], cab: ['blues deville 4x10'], p: { ...WORSHIP[2].p } },
  ] },
  { id: 'ambient', title: 'Ambient', desc: 'pads con chorus y delay', scenes: [
    { name: 'Ambient clean', amp: ['twin reverb · vibrato brillante'], pedal: null, cab: ['vibrolux 2x10'], p: { ...WORSHIP[0].p, modOn: true, modType: 0, modRate: 0.6, modDepth: 35, modMix: 30, delayMix: 16, reverbMix: 26, reverbDecay: 4.5 } },
    { name: 'Ambient lead', amp: ['dc30 ch2 brt cut2 vol 35'], pedal: ['timmy · medio'], cab: ['dc30 2x12'], p: { ...WORSHIP[1].p } },
    { name: 'Ambient crunch', amp: ['magnatone 59 · empujado'], pedal: ['morning glory · medio y cálido'], cab: ['a30 64 · g12'], p: { ...WORSHIP[2].p } },
  ] },
  { id: 'blues', title: 'Blues', desc: 'Blues Driver y Bluesbreaker', scenes: [
    { name: 'Blues clean', amp: ['bugera 333 · clean'], pedal: null, cab: ['hot rod deluxe 1x12'], p: { ...WORSHIP[0].p } },
    { name: 'Blues lead', amp: ['magnatone 59 · canal 2'], pedal: ['blues driver · ganancia 50 %'], cab: ['deluxe reverb 1x12 · toma c'], p: { ...WORSHIP[1].p } },
    { name: 'Blues crunch', amp: ['jcm900 · canal a g4'], pedal: ['bluesbreaker · overdrive'], cab: ['1962 bluesbreaker 2x12'], p: { ...WORSHIP[2].p } },
  ] },
];

// Afinado medido (scripts/tune.mjs): corte de agudos y graves, aire y volumen de cada escena.
export const SOUND_BANKS = SOUND_BANKS0.map((b) => ({ ...b, scenes: b.scenes.map((w) => ({ ...w, p: { ...w.p, ...(TUNE[w.name] || {}) } })) }));
