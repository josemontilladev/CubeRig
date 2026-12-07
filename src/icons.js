// ─────────────────────────────────────────────────────────────────────────
// Iconos de CubeRig: dibujo propio, de línea, monocromos (heredan el color del texto).
// Rejilla de 24 × 24, trazo 1,5, puntas redondas. Todo icono de la app sale de aquí.
// ─────────────────────────────────────────────────────────────────────────
const P = {
  // Bloques de la cadena
  gate: '<path d="M3 12h3.2l1.6-4.5 2.6 9 2.6-9 2.6 9 1.6-4.5H21"/><path d="M3 5.5v13M21 5.5v13" opacity=".55"/>',
  drive: '<path d="M2.5 15.5c1.4 0 1.6-7 3.5-7h3c1.9 0 2.1 7 4 7h3c1.9 0 2.1-7 4-7h1.5"/><path d="M2.5 8.5h19M2.5 15.5h19" opacity=".35" stroke-dasharray="1.5 2.5"/>',
  amp: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M2.5 10h19"/><circle cx="6.5" cy="7.8" r=".9" fill="currentColor" stroke="none"/><circle cx="9.7" cy="7.8" r=".9" fill="currentColor" stroke="none"/><circle cx="12.9" cy="7.8" r=".9" fill="currentColor" stroke="none"/><path d="M17 7.8h2"/><path d="M6 13.2h12M6 15.6h12" opacity=".6"/>',
  cab: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><circle cx="12" cy="13" r="5"/><circle cx="12" cy="13" r="1.6"/><path d="M8 5.8h8" opacity=".6"/>',
  eq: '<path d="M5 4v16M12 4v16M19 4v16" opacity=".5"/><rect x="3" y="12.5" width="4" height="3" rx="1"/><rect x="10" y="7" width="4" height="3" rx="1"/><rect x="17" y="10" width="4" height="3" rx="1"/>',
  mod: '<path d="M2.5 12c2.2-6.5 4.6-6.5 6.8 0s4.6 6.5 6.8 0 3.4-4.8 5.4-4.8"/><path d="M2.5 12c2.2 4 4.6 4 6.8 0" opacity=".45"/>',
  delay: '<path d="M4 5v14"/><path d="M9 7.5v9" opacity=".8"/><path d="M14 9.5v5" opacity=".6"/><path d="M19 11v2" opacity=".4"/>',
  reverb: '<circle cx="12" cy="12" r="1.6"/><path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6"/><path d="M5.3 5.3a9.5 9.5 0 0 0 0 13.4M18.7 5.3a9.5 9.5 0 0 1 0 13.4" opacity=".5"/>',
  // Controles
  power: '<path d="M12 3.5v7.5"/><path d="M6.6 6.8a7.5 7.5 0 1 0 10.8 0"/>',
  chevL: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
  chevR: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
  chevD: '<path d="M6.5 9.5 12 15l5.5-5.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>',
  bank: '<rect x="3.5" y="4" width="17" height="5" rx="1.5"/><rect x="3.5" y="10.5" width="17" height="5" rx="1.5" opacity=".7"/><rect x="3.5" y="17" width="17" height="3.5" rx="1.5" opacity=".45"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  foot: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" opacity=".35"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  stomp: '<rect x="5.5" y="2.5" width="13" height="19" rx="2.5"/><circle cx="9.5" cy="7" r="1.6"/><circle cx="14.5" cy="7" r="1.6"/><circle cx="12" cy="16.5" r="2.4"/><path d="M3 8.5h2.5M18.5 8.5H21" opacity=".6"/>',
  download: '<path d="M12 3.5v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M4 16.5v2A2 2 0 0 0 6 20.5h12a2 2 0 0 0 2-2v-2"/>',
  library: '<rect x="3.5" y="4" width="4" height="16" rx="1.2"/><rect x="9.5" y="4" width="4" height="16" rx="1.2"/><path d="m15.6 5.2 3.8-1 4 15.4-3.8 1Z" transform="translate(-2 0)"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',
  folder: '<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2.2h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  trash: '<path d="M4 6.5h16"/><path d="M9.5 6.5V4.8A1.3 1.3 0 0 1 10.8 3.5h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7"/><path d="M6 6.5l.9 12.2A2 2 0 0 0 8.9 20.5h6.2a2 2 0 0 0 2-1.8l.9-12.2"/><path d="M10 10.5v6M14 10.5v6" opacity=".6"/>',
  qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.5"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.5"/><path d="M14 14h2.5v2.5M20.5 14v.01M14 20.5h.01M17.5 18v2.5h3v-3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  star: '<path d="m12 3.8 2.5 5.1 5.6.8-4.05 3.95.95 5.6L12 16.6l-5 2.65.95-5.6L3.9 9.7l5.6-.8Z"/>',
  tuner: '<path d="M3.5 16.5a8.5 8.5 0 0 1 17 0"/><path d="M12 16.5 15.6 10"/><circle cx="12" cy="16.5" r="1.3" fill="currentColor" stroke="none"/><path d="M12 8v1.6M6 10.5l1.1 1.1M18 10.5l-1.1 1.1" opacity=".55"/><path d="M4 20h16" opacity=".4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  signal: '<path d="M3 12h3.5l2.5-6 4 12 2.5-6H21"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4Z"/><path d="M12 10v4.5"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
  save: '<path d="M5.5 3.5h10l3 3v12a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z"/><path d="M8 3.5v4.5h7V3.5" opacity=".7"/><rect x="7.5" y="13" width="9" height="7.5" rx="1" opacity=".7"/>',
  undo: '<path d="M9 7 4.5 11.5 9 16"/><path d="M4.5 11.5H15a4.5 4.5 0 0 1 0 9h-2"/>',
  wave: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2M21 12h0"/>',
  model: '<path d="M4 18.5V8.5l8-4.5 8 4.5v10"/><path d="M4 8.5l8 4.5 8-4.5M12 13v8" opacity=".6"/>',
  in: '<path d="M3 12h11"/><path d="M10 8l4 4-4 4"/><path d="M17.5 4.5v15"/>',
  comp: '<path d="M4 12h16"/><path d="M12 3.5V9M9.5 6.5 12 9l2.5-2.5"/><path d="M12 20.5V15M9.5 17.5 12 15l2.5 2.5"/>',
  out: '<path d="M6.5 4.5v15"/><path d="M10 12h11"/><path d="M17 8l4 4-4 4"/>',
};
/** SVG de un icono. `cls` se añade a la clase «ic». */
export function icon(name, cls = '') {
  return `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}
export const ICONS = Object.keys(P);
