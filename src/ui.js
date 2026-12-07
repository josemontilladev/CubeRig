// ─────────────────────────────────────────────────────────────────────────
// Diálogo de confirmación de CubeRig (sustituye al confirm() del sistema).
// confirmDialog({ icon, title, text, ok, danger }) → Promise<boolean>
// Enter acepta, Escape o clic fuera cancela. El foco vuelve a donde estaba.
// ─────────────────────────────────────────────────────────────────────────
import { icon as ic } from './icons.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function confirmDialog({ icon = 'alert', title, text = '', ok = 'Aceptar', cancel = 'Cancelar', danger = false } = {}) {
  return new Promise((resolve) => {
    const back = document.activeElement;
    const wrap = document.createElement('div');
    wrap.className = 'dlg-back';
    wrap.innerHTML = `<div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="dlg-t">
      <div class="dlg-head"><span class="dlg-ic${danger ? ' danger' : ''}">${ic(icon)}</span><b id="dlg-t">${esc(title)}</b></div>
      ${text ? `<p class="dlg-text">${esc(text).replace(/\n/g, '<br>')}</p>` : ''}
      <div class="dlg-actions"><button type="button" class="btn btn-ghost" data-r="0">${esc(cancel)}</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-r="1">${esc(ok)}</button></div>
    </div>`;
    const done = (r) => { document.removeEventListener('keydown', key, true); wrap.classList.remove('show'); setTimeout(() => wrap.remove(), 140); back?.focus?.(); resolve(r); };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === 'Enter' && !e.target.closest?.('[data-r="0"]')) { e.preventDefault(); e.stopPropagation(); done(true); }
    };
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) done(false); });
    wrap.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); });
    document.addEventListener('keydown', key, true);
    document.body.append(wrap);
    requestAnimationFrame(() => { wrap.classList.add('show'); wrap.querySelector('[data-r="1"]').focus(); });
  });
}

// ─────────────────────────────────────────────────────────────────────────
// Desplegables con el estilo de la app. Cada <select> se queda en la página (oculto) y sigue
// siendo el que manda: el botón de encima abre una lista propia y al elegir se cambia su valor
// y se lanza «change», así el resto del código no cambia. Se aplica solo a los que van apareciendo.
// ─────────────────────────────────────────────────────────────────────────
const CS = { pop: null, list: null, glide: null, sel: null, btn: null, idx: -1 };
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const optLabel = (sel) => sel.options[sel.selectedIndex]?.textContent || '';
function syncBtn(sel) {
  const b = sel.nextElementSibling; if (!b?.classList.contains('csel')) return;
  const t = optLabel(sel);
  if (b.firstElementChild.textContent !== t) b.firstElementChild.textContent = t;
  b.disabled = sel.disabled;
  if (sel.title && b.title !== sel.title) b.title = sel.title;
}
function enhance(sel) {
  if (sel.dataset.cs || sel.multiple || sel.size > 1) return;
  sel.dataset.cs = '1'; sel.classList.add('cs-native'); sel.tabIndex = -1;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'csel';
  b.setAttribute('aria-haspopup', 'listbox'); b.setAttribute('aria-expanded', 'false');
  const lab = sel.getAttribute('aria-label') || sel.closest('label')?.textContent.trim().split('\n')[0] || '';
  if (lab) b.setAttribute('aria-label', lab);
  b.innerHTML = `<span></span>${ic('chevD')}`;
  sel.after(b); syncBtn(sel);
  sel.addEventListener('change', () => syncBtn(sel));
  b.addEventListener('click', (e) => { e.stopPropagation(); if (CS.sel === sel) closeSel(); else openSel(sel, b); });
  b.addEventListener('keydown', (e) => { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key) && CS.sel !== sel) { e.preventDefault(); openSel(sel, b); } });
}
function paintPop() {
  const sel = CS.sel; if (!sel) return;
  CS.list.innerHTML = [...sel.options].map((o, i) => `<div role="option" class="cs-opt${i === sel.selectedIndex ? ' on' : ''}${i === CS.idx ? ' hi' : ''}${o.disabled ? ' off' : ''}" data-i="${i}" aria-selected="${i === sel.selectedIndex}"><span>${esc(o.textContent)}</span>${i === sel.selectedIndex ? ic('check') : ''}</div>`).join('');
  glideTo(CS.list.querySelector('.cs-opt.hi'));
}
// El resalte es una sola capa que se desliza bajo la opción señalada (como en LivePads).
function glideTo(o, snap) {
  const g = CS.glide; if (!g) return;
  if (!o) { g.style.opacity = '0'; return; }
  const first = g.style.opacity !== '1';
  if (first || snap || reduced()) g.classList.add('snap'); else g.classList.remove('snap');
  g.style.transform = `translateY(${o.offsetTop}px)`; g.style.height = o.offsetHeight + 'px';
  g.style.opacity = '1';
  if (first) { void g.offsetWidth; g.classList.remove('snap'); }
}
function place() {
  const r = CS.btn.getBoundingClientRect(), p = CS.pop;
  p.style.minWidth = r.width + 'px';
  const h = Math.min(p.scrollHeight, 320), below = innerHeight - r.bottom - 10, above = r.top - 10;
  const up = below < h && above > below;
  p.style.maxHeight = Math.max(120, Math.min(320, up ? above : below)) + 'px';
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8)) + 'px';
  p.style.top = (up ? r.top - Math.min(h, above) - 6 : r.bottom + 6) + 'px';
  p.classList.toggle('up', up);
}
function openSel(sel, btn) {
  closeSel();
  if (sel.disabled) return;
  if (!CS.pop) {
    CS.pop = document.createElement('div'); CS.pop.className = 'cs-pop'; CS.pop.setAttribute('role', 'listbox');
    CS.pop.innerHTML = '<div class="cs-glide" aria-hidden="true"></div><div class="cs-list"></div>';
    CS.glide = CS.pop.firstChild; CS.list = CS.pop.lastChild;
    document.body.append(CS.pop);
    CS.pop.addEventListener('pointerdown', (e) => e.stopPropagation());
    CS.pop.addEventListener('click', (e) => { const o = e.target.closest('.cs-opt'); if (o && !o.classList.contains('off')) choose(+o.dataset.i); });
    CS.pop.addEventListener('mousemove', (e) => { const o = e.target.closest('.cs-opt'); if (o && +o.dataset.i !== CS.idx && !o.classList.contains('off')) { CS.idx = +o.dataset.i; CS.pop.querySelectorAll('.cs-opt').forEach((x) => x.classList.toggle('hi', +x.dataset.i === CS.idx)); glideTo(o); } });
  }
  CS.sel = sel; CS.btn = btn; CS.idx = sel.selectedIndex;
  CS.glide.style.opacity = '0';
  syncBtn(sel); CS.pop.hidden = false; paintPop();
  CS.pop.classList.remove('in'); void CS.pop.offsetWidth; CS.pop.classList.add('in');
  CS.pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); btn.classList.add('open');
  place();
  CS.pop.querySelector('.cs-opt.on')?.scrollIntoView({ block: 'nearest' });
}
function closeSel() {
  if (!CS.sel) return;
  CS.pop.hidden = true; CS.btn?.setAttribute('aria-expanded', 'false'); CS.btn?.classList.remove('open');
  CS.sel = null; CS.btn = null;
}
function choose(i) {
  const sel = CS.sel, btn = CS.btn; if (!sel) return;
  closeSel();
  if (i !== sel.selectedIndex) { sel.selectedIndex = i; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); }
  syncBtn(sel); if (btn?.isConnected) btn.focus();
}
function move(d) {
  const o = [...CS.sel.options]; let i = CS.idx;
  for (let k = 0; k < o.length; k++) { i = (i + d + o.length) % o.length; if (!o[i].disabled) break; }
  CS.idx = i; paintPop(); CS.pop.querySelector('.cs-opt.hi')?.scrollIntoView({ block: 'nearest' });
}
/** Activa los desplegables propios en toda la ventana (una vez). */
export function initSelects() {
  const scan = () => { document.querySelectorAll('select:not([data-cs])').forEach(enhance); document.querySelectorAll('select[data-cs]').forEach(syncBtn); document.querySelectorAll('input[type="range"]').forEach(rangeFill); document.querySelectorAll(SEG).forEach(segKnob); if (CS.sel && !CS.sel.isConnected) closeSel(); };
  scan();
  document.addEventListener('input', (e) => { if (e.target.matches?.('input[type="range"]')) rangeFill(e.target); }, true);
  initTips();
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('pointerdown', () => closeSel());
  window.addEventListener('resize', () => closeSel());
  document.addEventListener('scroll', (e) => { if (CS.sel && !CS.pop.contains(e.target)) closeSel(); }, true);
  document.addEventListener('keydown', (e) => {
    if (!CS.sel) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const b = CS.btn; closeSel(); b?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(CS.idx); }
    else if (e.key === 'Tab') closeSel();
  }, true);
}

// Deslizadores: la parte recorrida se pinta con el color de la app (variable --pct).
function rangeFill(r) {
  const min = +r.min || 0, max = r.max === '' ? 100 : +r.max, pct = max > min ? ((+r.value - min) / (max - min)) * 100 : 0;
  const v = pct.toFixed(1) + '%'; if (r.style.getPropertyValue('--pct') !== v) r.style.setProperty('--pct', v);
}

// Avisos al pasar el ratón: el «title» del sistema se cambia por una burbuja con el estilo de la app.
// El texto se guarda en data-tip para que el sistema no saque el suyo encima.
function initTips() {
  const tip = document.createElement('div'); tip.className = 'tip'; tip.setAttribute('role', 'tooltip'); document.body.append(tip);
  let cur = null, timer = 0;
  const hide = () => { clearTimeout(timer); timer = 0; cur = null; tip.classList.remove('show'); };
  const show = (el) => {
    const t = el.dataset.tip; if (!t || !el.isConnected) return;
    tip.textContent = t; tip.style.left = '0px'; tip.style.top = '0px';
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    let top = r.bottom + 8; if (top + h > innerHeight - 6) top = r.top - h - 8;
    tip.style.left = Math.max(6, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 6)) + 'px';
    tip.style.top = Math.max(6, top) + 'px';
    tip.classList.add('show');
  };
  document.addEventListener('pointerover', (e) => {
    const el = e.target.closest?.('[title], [data-tip]'); if (el === cur) return;
    hide(); if (!el) return;
    if (el.hasAttribute('title')) { const t = el.getAttribute('title'); el.removeAttribute('title'); if (t) { el.dataset.tip = t; if (!el.hasAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', t); } }
    if (!el.dataset.tip) return;
    cur = el; timer = setTimeout(() => show(el), 450);
  });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', hide, true);
  document.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
}

// Selectores segmentados (Pedalera / Portátil, vistas, pestañas de la biblioteca): una pastilla
// se desliza hasta la opción elegida con un rebote leve, en vez de saltar de botón en botón.
const SEG = '.modes, .lp-tabs';
const segSeen = new WeakSet();
function placeKnob(box, snap) {
  const k = box.querySelector(':scope > .seg-knob'), on = box.querySelector(':scope > .on');
  if (!k) return;
  if (!on || !on.offsetWidth) { k.style.opacity = '0'; return; }
  const first = k.style.opacity !== '1';
  k.classList.toggle('snap', first || snap || reduced());
  k.style.width = on.offsetWidth + 'px'; k.style.height = on.offsetHeight + 'px';
  k.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
  k.style.opacity = '1';
  if (first) { void k.offsetWidth; k.classList.remove('snap'); }
}
function segKnob(box) {
  if (segSeen.has(box)) return; segSeen.add(box);
  box.classList.add('has-knob');
  const k = document.createElement('span'); k.className = 'seg-knob'; k.setAttribute('aria-hidden', 'true');
  box.prepend(k);
  new MutationObserver(() => placeKnob(box)).observe(box, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
  new ResizeObserver(() => placeKnob(box, true)).observe(box);
  placeKnob(box, true);
}
