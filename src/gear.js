// ─────────────────────────────────────────────────────────────────────────
// Bloques de la cadena (los dos modos): cuadrado redondeado con borde del color de su
// categoría, icono propio de línea (icons.js), nombre y modelo debajo. Encendido = borde
// lleno; apagado = borde tenue. Líneas rectas y finas entre bloques.
// ─────────────────────────────────────────────────────────────────────────
import { icon } from './icons.js';
import { PEDAL_LOOKS, AMP_LOOKS } from './looks.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Color e icono por categoría (iguales en el PC y en el móvil).
export const CAT = {
  input: { color: '#a9b1b6', icon: 'gate' },
  comp: { color: '#e8c25a', icon: 'comp' },
  pedal: { color: '#3fcf6e', icon: 'drive' },
  amp: { color: '#ff5b45', icon: 'amp' },
  cab: { color: '#f2b43d', icon: 'cab' },
  eq: { color: '#4d8dff', icon: 'eq' },
  mod: { color: '#a46cff', icon: 'mod' },
  delay: { color: '#25d0c3', icon: 'delay' },
  reverb: { color: '#7180ff', icon: 'reverb' },
};

// Vista del tablero: «modern» (bloques con iconos) o «real» (pedales como de verdad).
export let VIEW = (() => { try { return localStorage.getItem('cuberig.view') === 'real' ? 'real' : 'modern'; } catch (_) { return 'modern'; } })();
export function setView(v) {
  VIEW = v === 'real' ? 'real' : 'modern';
  try { localStorage.setItem('cuberig.view', VIEW); } catch (_) {}
  document.body.classList.toggle('view-real', VIEW === 'real');
  window.dispatchEvent(new CustomEvent('cuberig:view'));
}

/** Ángulo de una perilla (de −135° a +135°) para un valor entre min y max. */
export const knobAngle = (v, min, max) => (-135 + Math.max(0, Math.min(1, (v - min) / (max - min || 1))) * 270).toFixed(0) + 'deg';

function block({ id, name, on, sub = '', subRef = '', note = '', noteRef = false, toggle = id, empty = false, color = '' }) {
  const c = { ...(CAT[id] || CAT.input), ...(color ? { color } : {}) };
  return `<button type="button" class="fx${on ? ' is-on' : ''}${empty ? ' empty' : ''}" data-fx="${id}" style="--c:${c.color}" aria-label="${esc(name)}">
    <span class="tile"><i class="sj in"></i><i class="sj out"></i>${icon(c.icon, 'tile-ic')}${toggle ? `<span class="pw" data-toggle="${toggle}" role="button" title="Encender o apagar" aria-label="Encender o apagar ${esc(name)}">${icon('power')}</span>` : ''}</span>
    <span class="blk-name">${esc(name)}</span>
    <span class="blk-sub"><b${subRef ? ` data-ref="${subRef}"` : ''} title="${esc(sub)}">${esc(sub)}</b>${note || noteRef ? `<small>${esc(note)}</small>` : ''}</span>
  </button>`;
}

/** Efecto genérico (pedal, entrada, EQ, mod, delay, reverb). */
export function stompHtml({ id, name, on, sub = '', toggle = id, knobs = [], look = null, title = '' }) {
  if (VIEW === 'real') return realStomp({ id, name, on, sub, toggle, knobs, look, title });
  return block({ id, name, on, sub: sub || title, toggle: toggle || null, empty: sub === 'Vacío', color: look ? PEDAL_LOOKS[look]?.color : '' });
}
/** Ampli: el modelo como subtítulo. `refs` marca los textos que el modo pedalera actualiza sin repintar. */
export function ampHtml({ on = true, title, sub, refs = false, toggle = 'amp', knobs = [], brand = 'Amp', look = 'brit' }) {
  if (VIEW === 'real') return realAmp({ on, title, sub, refs, toggle, knobs, brand, look });
  return block({ id: 'amp', name: 'Amp', on, sub: title, subRef: refs ? 'amp-name' : '', note: sub, noteRef: refs, toggle, empty: title === 'Sin modelo' });
}
/** Gabinete (IR). */
export function cabHtml({ on = true, name, empty = false, refs = false, toggle = 'cab' }) {
  if (VIEW === 'real') return realCab({ on, name, empty, refs, toggle });
  return block({ id: 'cab', name: 'Cab', on, sub: name, subRef: refs ? 'cab-name' : '', toggle, empty });
}

/** Líneas entre bloques: rectas a la altura del centro del cuadrado, con un punto en cada unión. */
export function cablesSvg(board, chain) {
  if (VIEW === 'real') return patchCables(board, chain);
  const br = board.getBoundingClientRect(), nodes = [...chain.children];
  const pt = (el, side) => {
    const j = el.querySelector(side === 'r' ? '.sj.out' : '.sj.in') || el.querySelector('.cap-anchor') || el;
    const r = j.getBoundingClientRect();
    return { x: (side === 'r' ? r.right : r.left) - br.left + board.scrollLeft, y: r.top + r.height / 2 - br.top + board.scrollTop };
  };
  let d = '', dots = '';
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = pt(nodes[i], 'r'), b = pt(nodes[i + 1], 'l');
    if (Math.abs(a.y - b.y) < 1.5) d += `M${a.x.toFixed(1)} ${a.y.toFixed(1)} H${b.x.toFixed(1)} `;
    else { const mx = ((a.x + b.x) / 2).toFixed(1); d += `M${a.x.toFixed(1)} ${a.y.toFixed(1)} H${mx} V${b.y.toFixed(1)} H${b.x.toFixed(1)} `; }
    if (i > 0) dots += `<circle cx="${a.x.toFixed(1)}" cy="${a.y.toFixed(1)}" r="2.6"/>`;
  }
  return `<path d="${d}"/><g class="cb-dots">${dots}</g>`;
}

// ── Vista «Pedales»: equipo como de verdad ───────────────────────────────
const KNOB_LABEL = {
  gain: 'Ganancia', tone: 'Tono', volume: 'Volumen', mod: 'Mod', time: 'Tiempo', fb: 'Repet.', mix: 'Mezcla', reverb: 'Nivel',
  input: 'Entrada', gate: 'Puerta', pedalLevel: 'Nivel', ampLevel: 'Nivel', bass: 'Graves', mid: 'Medios', treble: 'Agudos', presence: 'Presencia',
  pedal2Level: 'Nivel', pedal3Level: 'Nivel', compSustain: 'Sustain', compBlend: 'Mezcla', delayMs: 'Tiempo', delayFb: 'Repet.', delayMix: 'Mezcla',
  reverbDecay: 'Duración', reverbMix: 'Mezcla', modRate: 'Velocidad', modDepth: 'Profund.', modMix: 'Mezcla',
};
const knob = ({ k, r }, cls = '') => `<span class="kw${cls}"><span class="kn mini" data-k="${k}" style="--r:${r}"><i></i></span><small>${esc(KNOB_LABEL[k] || k)}</small></span>`;
const screws = '<i class="scr tl"></i><i class="scr tr"></i><i class="scr bl"></i><i class="scr br"></i>';
const corners = '<i class="cor tl"></i><i class="cor tr"></i><i class="cor bl"></i><i class="cor br"></i>';
const jacks = '<i class="sj in" aria-hidden="true"></i><i class="sj out" aria-hidden="true"></i>';
// Rótulos de la tabla: qué es (encima) y qué modelo o ajuste lleva (debajo, en su color).
const labels = (top, bot) => `<span class="rl-top">${esc(top)}</span>${bot ? `<span class="rl-bot" title="${esc(bot)}">${esc(bot)}</span>` : ''}`;
const footswitch = (toggle, name) => (toggle ? `<span class="switch" data-toggle="${toggle}" role="button" aria-label="Encender o apagar ${esc(name)}"><i></i></span>` : '');

// Perilla de adorno (los ajustes que quedaron fijos en la captura NAM): a las 12, sin control.
const fixedKnob = (label, cls) => `<span class="kw fixed${cls}" title="Fijo en la captura"><span class="kn"><i></i></span><small>${esc(label)}</small></span>`;
function realStomp({ id, name, on, sub, toggle, knobs, look, title }) {
  const c = CAT[id] || CAT.input, L = look ? PEDAL_LOOKS[look] : null;
  // El EQ no tiene footswitch: su perilla de volumen ocupa ese sitio.
  const big = id === 'eq' && knobs.length > 4 ? knobs[knobs.length - 1] : null;
  let row = big ? knobs.slice(0, -1) : knobs, rowHtml;
  if (L) {
    // Pedal con aspecto: sus perillas de siempre; la de nivel es la que funciona (la última de la lista).
    const n = L.labels.length, cls = n > 2 ? ' sm' : '';
    rowHtml = L.labels.map((lab, i) => (i === n - 1 || (n === 1) ? knob({ ...row[0] }, cls).replace(/<small>[^<]*<\/small>/, `<small>${esc(lab)}</small>`) : fixedKnob(lab, cls))).join('');
    row = L.labels;
  } else rowHtml = row.map((x) => knob(x, row.length > 2 ? ' sm' : '')).join('');
  const style = L ? `--c:${L.color};--ink:${L.ink}` : `--c:${c.color}`;
  return `<button type="button" class="fx real${on ? ' is-on' : ''}${sub === 'Vacío' ? ' empty' : ''}" data-fx="${id}" style="${style}" aria-label="${esc(name)}">
    <div class="rs k${Math.min(row.length, 4)}${L ? ` look kn-${L.knob}${L.finish ? ' fin-' + L.finish : ''}` : ''}">${screws}${jacks}<span class="led" aria-hidden="true"></span>
      <div class="kr">${rowHtml}</div>
      <div class="plate"><b>${esc(title || name)}</b></div>
      ${big ? `<div class="kr big">${knob(big)}</div>` : footswitch(toggle, name)}
    </div>${labels(name, sub || (title && title !== name ? title : ''))}</button>`;
}
function realAmp({ on, title, sub, refs, toggle, knobs, brand, look }) {
  const L = AMP_LOOKS[look] || AMP_LOOKS.brit;
  // Panel con sus perillas de siempre; la última (la de nivel) es la que funciona si hay una sola real.
  const panel = knobs.length === 1 ? L.labels.map((lab, i) => (i === L.labels.length - 1 ? knob(knobs[0], ' xs').replace(/<small>[^<]*<\/small>/, `<small>${esc(lab)}</small>`) : fixedKnob(lab, ' xs'))).join('') : knobs.map((x) => knob(x, ' xs')).join('');
  return `<button type="button" class="fx real${on ? ' is-on' : ''}" data-fx="amp" aria-label="Amplificador">
    <div class="ra amp-${look in AMP_LOOKS ? look : 'brit'}"><span class="handle" aria-hidden="true"></span>${corners}${jacks}
      <div class="ra-panel"><span class="ra-brand">${esc(brand)}</span><div class="kr">${panel}</div>
        ${toggle ? `<span class="ra-power" data-toggle="${toggle}" role="button" aria-label="Encender o apagar el ampli"><span class="led jewel"></span></span>` : '<span class="led jewel"></span>'}</div>
      <div class="ra-grill"><div class="ra-logo"><b${refs ? ' data-ref="amp-name"' : ''}>${esc(title)}</b><small>${esc(sub)}</small></div></div>
    </div>${labels('Amp', '')}</button>`;
}
function realCab({ on, name, empty, refs, toggle }) {
  return `<button type="button" class="fx real${on ? ' is-on' : ''}${empty ? ' empty' : ''}" data-fx="cab" aria-label="Gabinete">
    <div class="rc">${corners}${jacks}<div class="rc-cloth"><span class="rc-cone"></span></div>
      <div class="rc-foot"><b class="rc-plate"${refs ? ' data-ref="cab-name"' : ''} title="${esc(name)}">${esc(name)}</b>${toggle ? `<span class="rc-power" data-toggle="${toggle}" role="button" aria-label="Encender o apagar el gabinete"><span class="led"></span></span>` : ''}</div>
    </div>${labels('Cab', '')}</button>`;
}
/** Cables de parche con caída y clavijas, de jack a jack. */
function patchCables(board, chain) {
  const br = board.getBoundingClientRect(), nodes = [...chain.children];
  const z = parseFloat(getComputedStyle(chain).zoom) || 1;
  const pt = (el, side) => {
    const j = el.querySelector(side === 'r' ? '.sj.out' : '.sj.in') || el.querySelector('.cap-anchor') || el;
    const r = j.getBoundingClientRect();
    return { x: (side === 'r' ? r.right : r.left) - br.left + board.scrollLeft, y: r.top + r.height / 2 - br.top + board.scrollTop };
  };
  const plug = (x, y, dir) => `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(dir * z).toFixed(3)} ${z.toFixed(3)})"><rect x="0" y="-4.5" width="7" height="9" rx="1" fill="url(#plugMetal)"/><rect x="6" y="-6" width="15" height="12" rx="3" fill="#1a1c1e"/><rect x="7.5" y="-6" width="2" height="12" fill="rgba(255,255,255,.08)"/><rect x="20" y="-3.5" width="6" height="7" rx="2" fill="#26292b"/></g>`;
  let out = '', plugs = '';
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = pt(nodes[i], 'r'), b = pt(nodes[i + 1], 'l');
    const ax = a.x + 25 * z, bx = b.x - 25 * z, dist = Math.max(1, bx - ax);
    const sag = Math.min(52, 14 + dist * 0.4) * z;
    const d = `M${ax.toFixed(1)} ${a.y.toFixed(1)} C${(ax + dist * 0.3).toFixed(1)} ${(a.y + sag).toFixed(1)} ${(bx - dist * 0.3).toFixed(1)} ${(b.y + sag).toFixed(1)} ${bx.toFixed(1)} ${b.y.toFixed(1)}`;
    out += `<path class="cb-sh" d="${d}" transform="translate(0 ${(7 * z).toFixed(1)})"/><path class="cb" d="${d}" style="stroke-width:${(6.5 * z).toFixed(1)}"/><path class="cb-hi" d="${d}" transform="translate(0 ${(-1.4 * z).toFixed(1)})" style="stroke-width:${(1.6 * z).toFixed(1)}"/>`;
    plugs += plug(a.x, a.y, 1) + plug(b.x, b.y, -1);
  }
  return `<defs><linearGradient id="plugMetal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3f5f6"/><stop offset=".45" stop-color="#aeb4b8"/><stop offset="1" stop-color="#5b6166"/></linearGradient></defs><g class="real-cables">${out}${plugs}</g>`;
}
