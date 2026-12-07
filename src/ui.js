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
