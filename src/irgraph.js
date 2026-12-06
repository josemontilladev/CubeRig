// Dibujo de una IR: respuesta en frecuencia (40 Hz–20 kHz) y forma de onda.
import { response } from './ir.js';

export function irGraph(samples) {
  // Respuesta en frecuencia (40 Hz–20 kHz, 0 a −42 dB) y la forma de onda debajo.
  const W = 520, H = 112, top = 6, bot = 20, R = response(samples, 140);
  const x = (f) => (Math.log(f / 40) / Math.log(20000 / 40)) * W;
  const y = (db) => top + Math.min(1, Math.max(0, -db / 42)) * (H - top - bot);
  const line = R.map((o, i) => `${i ? 'L' : 'M'}${x(o.f).toFixed(1)} ${y(o.db).toFixed(1)}`).join(' ');
  const grid = [100, 1000, 10000].map((f) => `<line x1="${x(f)}" x2="${x(f)}" y1="${top}" y2="${H - bot}"/><text x="${x(f) + 4}" y="${H - 8}">${f >= 1000 ? f / 1000 + ' kHz' : f + ' Hz'}</text>`).join('')
    + [-12, -24, -36].map((d) => `<line x1="0" x2="${W}" y1="${y(d)}" y2="${y(d)}"/>`).join('');
  let peak = 0; for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const wv = Array.from(samples, (v, i) => `${i ? 'L' : 'M'}${(i / (samples.length - 1) * W).toFixed(1)} ${(22 - (v / (peak || 1)) * 20).toFixed(1)}`).join(' ');
  return `<svg class="irg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Respuesta en frecuencia de la IR"><g class="grid">${grid}</g>
      <path class="fill" d="${line} L${W} ${H - bot} L0 ${H - bot} Z"/><path class="curve" d="${line}"/></svg>
    <svg class="irw" viewBox="0 0 ${W} 44" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="${W}" y1="22" y2="22"/><path d="${wv}"/></svg>`;
}
