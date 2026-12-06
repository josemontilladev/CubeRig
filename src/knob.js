// Perilla SVG de CubeRig. spec = { min, max, step?, fmt?(v) → texto, center? (perillas ±) }.
// Arrastrar (Mayús = fino), rueda o flechas. Doble clic vuelve al valor por defecto (spec.def).
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let kid = 0;
export function knob({ label, spec, onInput }) {
  const p = { step: 1, ...spec };
  const clamp = (v) => { const s = Math.round((Math.max(p.min, Math.min(p.max, Number(v) || 0)) - p.min) / p.step) * p.step + p.min; return +s.toFixed(4); };
  const el = document.createElement('div');
  el.className = 'knob'; el.tabIndex = 0;
  el.setAttribute('role', 'slider'); el.setAttribute('aria-label', label);
  el.setAttribute('aria-valuemin', p.min); el.setAttribute('aria-valuemax', p.max);
  const id = 'capg' + (++kid);
  el.innerHTML = `<svg viewBox="0 0 70 70" aria-hidden="true"><defs><radialGradient id="${id}" cx="40%" cy="32%" r="75%"><stop offset="0" stop-color="#666b72"/><stop offset=".55" stop-color="#2c3035"/><stop offset="1" stop-color="#16181b"/></radialGradient></defs>
    <path class="trk" d=""/><path class="arc" d=""/><circle cx="35" cy="35" r="21" class="cap-ring"/><circle cx="35" cy="35" r="19.5" fill="url(#${id})"/><line class="ptr" x1="35" y1="33" x2="35" y2="19"/></svg><b></b><small>${esc(label)}</small>`;
  const A0 = -135, A1 = 135, R = 30;
  const pt = (a) => { const r = (a - 90) * Math.PI / 180; return [35 + R * Math.cos(r), 35 + R * Math.sin(r)]; };
  const arc = (a0, a1) => { if (a1 < a0) [a0, a1] = [a1, a0]; const [x0, y0] = pt(a0), [x1, y1] = pt(a1); return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
  el.querySelector('.trk').setAttribute('d', arc(A0, A1));
  let val = p.def ?? p.min;
  const paint = () => {
    const t = (val - p.min) / (p.max - p.min || 1), a = A0 + t * (A1 - A0);
    const from = p.center != null ? A0 + ((p.center - p.min) / (p.max - p.min)) * (A1 - A0) : A0;
    el.querySelector('.arc').setAttribute('d', Math.abs(a - from) > 0.5 ? arc(from, a) : '');
    el.querySelector('.ptr').setAttribute('transform', `rotate(${a} 35 35)`);
    el.querySelector('b').textContent = p.fmt ? p.fmt(val) : val;
    el.setAttribute('aria-valuenow', val);
  };
  const set = (v, emit) => { const nv = clamp(v); if (nv === val) return; val = nv; paint(); if (emit) onInput(val); };
  const svg = el.querySelector('svg');
  svg.addEventListener('pointerdown', (e) => {
    e.preventDefault(); svg.setPointerCapture(e.pointerId); el.focus();
    const y0 = e.clientY, v0 = val, range = p.max - p.min;
    const move = (ev) => set(v0 + ((y0 - ev.clientY) / (ev.shiftKey ? 600 : 160)) * range, true);
    const up = () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', up);
  });
  svg.addEventListener('dblclick', () => { if (p.def != null) set(p.def, true); });
  el.addEventListener('wheel', (e) => { e.preventDefault(); set(val + (e.deltaY < 0 ? 1 : -1) * p.step * (e.shiftKey ? 1 : Math.max(1, Math.round((p.max - p.min) / p.step / 40))), true); }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const st = e.shiftKey ? p.step : Math.max(p.step, Math.round((p.max - p.min) / 20 / p.step) * p.step);
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); set(val + st, true); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); set(val - st, true); }
  });
  paint();
  return { el, set: (v) => { val = clamp(v); paint(); } };
}
