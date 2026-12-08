// ─────────────────────────────────────────────────────────────────────────
// Aspecto de los pedales y amplis cargados (.nam) en la vista «Pedales».
// Se deduce del nombre del archivo y de sus datos (marca, modelo, tipo de sonido)
// y se puede cambiar a mano. Son estilos genéricos inspirados en familias de equipo
// (colores, acabados, perillas), sin logos ni diseños de ninguna marca.
// ─────────────────────────────────────────────────────────────────────────

// Pedales: color de la carcasa, tinta de la serigrafía, perillas y rótulos.
export const PEDAL_LOOKS = {
  green:  { name: 'Overdrive verde', color: '#3e9f5a', ink: '#f4fff6', knob: 'black', labels: ['Drive', 'Tono', 'Nivel'] },
  gold:   { name: 'Dorado transparente', color: '#c9a24a', ink: '#2a1d04', knob: 'cream', finish: 'metal', labels: ['Ganancia', 'Agudos', 'Salida'] },
  blue:   { name: 'Azul blues', color: '#2f6fd1', ink: '#ffffff', knob: 'black', labels: ['Nivel', 'Tono', 'Ganancia'] },
  orange: { name: 'Distorsión naranja', color: '#f07c22', ink: '#1d1004', knob: 'black', labels: ['Tono', 'Nivel', 'Dist'] },
  black:  { name: 'Distorsión negra', color: '#232427', ink: '#f2f2f2', knob: 'black', labels: ['Dist', 'Filtro', 'Volumen'] },
  fuzz:   { name: 'Fuzz plateado', color: '#b9bec2', ink: '#b3221a', knob: 'black', finish: 'metal', labels: ['Volumen', 'Tono', 'Sustain'] },
  red:    { name: 'Alta ganancia roja', color: '#c93a2c', ink: '#ffffff', knob: 'black', labels: ['Nivel', 'Graves', 'Agudos', 'Ganancia'] },
  yellow: { name: 'Crunch amarillo', color: '#e7c23a', ink: '#201804', knob: 'black', labels: ['Nivel', 'Tono', 'Drive'] },
  white:  { name: 'Boost blanco', color: '#e8e6df', ink: '#1b1b1d', knob: 'chrome', labels: ['Volumen'] },
  purple: { name: 'Morado', color: '#7d55c7', ink: '#ffffff', knob: 'cream', labels: ['Nivel', 'Tono', 'Drive'] },
};
// Amplis: tolex, panel, tela y color de la rotulación.
export const AMP_LOOKS = {
  brit:     { name: 'Británico (panel dorado)', labels: ['Presence', 'Bass', 'Middle', 'Treble'] },
  american: { name: 'Americano (panel plateado)', labels: ['Volume', 'Treble', 'Bass', 'Reverb'] },
  tweed:    { name: 'Tweed', labels: ['Vol', 'Tone', 'Presence'] },
  copper:   { name: 'Panel cobre (tela de rombos)', labels: ['Volume', 'Treble', 'Bass', 'Cut'] },
  metal:    { name: 'Alta ganancia (chapa)', labels: ['Gain', 'Low', 'Mid', 'High'] },
  cream:    { name: 'Boutique crema', labels: ['Gain', 'Bass', 'Mid', 'Treble'] },
};

const has = (t, re) => re.test(t);
/** Aspecto automático de un pedal a partir de su nombre y sus datos. */
export function autoPedalLook(entry) {
  if (!entry) return 'green';
  const t = `${entry.name || ''} ${entry.meta?.gear || ''}`.toLowerCase(), tone = entry.meta?.tone || '';
  if (has(t, /klon|centaur|\bkot\b|soul ?food|kts|horizon/)) return 'gold';
  if (has(t, /808|ts-?9|ts-?10|tube ?screamer|screamer|\bts\b|sd-?1|super ?drive|maxon|\bod-?9\b/)) return 'green';
  if (has(t, /blues ?driver|bd-?2|blues ?breaker|king of tone/)) return 'blue';
  if (has(t, /\brat\b|proco|\bds-?2\b/)) return 'black';
  if (has(t, /ds-?1|distortion|\bdist\b|plus/)) return 'orange';
  if (has(t, /fuzz|muff|tone ?bender|face|octavia/)) return 'fuzz';
  if (has(t, /boost|ep-?3|\bspb\b|treble ?booster|clean/)) return 'white';
  if (has(t, /metal|hm-?2|mt-?2|high ?gain|hi-?gain|zone/)) return 'red';
  if (tone === 'fuzz') return 'fuzz';
  if (tone === 'hi_gain') return 'red';
  if (tone === 'crunch') return 'yellow';
  if (tone === 'clean') return 'white';
  return 'green';
}
/** Aspecto automático de un ampli. */
export function autoAmpLook(entry) {
  if (!entry) return 'brit';
  const t = `${entry.name || ''} ${entry.meta?.gear || ''}`.toLowerCase(), tone = entry.meta?.tone || '';
  if (has(t, /tweed|5e3|bassman|champ 5f|narrow ?panel/)) return 'tweed';
  if (has(t, /vox|ac ?-?15|ac ?-?30|top ?boost|matchless|dc-?30/)) return 'copper';
  if (has(t, /fender|twin|deluxe|princeton|blackface|super ?reverb|vibrolux|vibro|champ|silverface|hot ?rod/)) return 'american';
  if (has(t, /5150|6505|evh|mesa|rectifier|recto|dual ?rec|peavey|engl|diezel|bogner|uberschall|invader|helga|krank|revv|soldano|slo/)) return 'metal';
  if (has(t, /dumble|ods|two ?rock|friedman|be-?100|dirty ?shirley|tone ?king|morgan|dr\.? ?z/)) return 'cream';
  if (has(t, /marshall|jcm|plexi|jvm|2203|2204|1959|silver ?jubilee|super ?lead|dsl|jtm|brit|orange|hiwatt/)) return 'brit';
  if (tone === 'hi_gain') return 'metal';
  if (tone === 'clean') return 'american';
  return 'brit';
}
/** Aspecto que se usa: el elegido a mano o el automático. */
export const pedalLook = (entry) => (entry?.look && PEDAL_LOOKS[entry.look] ? entry.look : autoPedalLook(entry));
export const ampLook = (entry) => (entry?.look && AMP_LOOKS[entry.look] ? entry.look : autoAmpLook(entry));

/** Nombre corto para rotular el equipo: sin el autor de la captura ni los datos técnicos del archivo. */
export function shortName(entry) {
  if (!entry) return '';
  let t = String(entry.name || '');
  const author = String(entry.meta?.author || '').trim();
  if (author && t.toLowerCase().startsWith(author.toLowerCase())) t = t.slice(author.length);
  else t = t.replace(/^[A-Z][a-zà-ü]+ [A-Z]\.?\s+(?!·)/, '');            // «Phillipe P », «Tim R » (no «Mark V · …»)
  t = t.split(/[\s_-]ESR|ESR[\s_\d]/i)[0];                               // «-ESR0,001…»
  t = t.split(/\s\S*@/)[0];                                              // «Tone@5_Level@5…»
  t = t.replace(/[\s_-](feather|lite|nano|standard|complex)\b.*$/i, ''); // tamaño del modelo NAM
  t = t.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t || entry.meta?.gear || entry.name;
}
