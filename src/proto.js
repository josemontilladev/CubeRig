// ─────────────────────────────────────────────────────────────────────────
// Protocolo de la Cube Baby (sacado de CubeSuite; mismo esquema que el Looper Pro
// de M-VAVE). Cada mensaje es un paquete de bytes:
//   00 59 | CMD | LEN (3 bytes, little-endian) | payload | CHK = ~suma(payload) & 0xFF
// empaquetado en 7 bits (flujo little-endian desde el bit más bajo) dentro de F0 … F7.
//   0x11 identificar · 0x12 estado · 0x21 borrar sector · 0x22 escribir · 0x23 leer · 0x24 comprobar · 0x00 ACK
// ─────────────────────────────────────────────────────────────────────────

export function checksum(payload) { let s = 0; for (const b of payload) s = (s + b) & 0xff; return (~s) & 0xff; }

export function packet(cmd, payload = []) {
  const n = payload.length;
  return [0x00, 0x59, cmd, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, ...payload, n ? checksum(payload) : 0xff];
}

export function to7(bytes) {
  const out = []; let acc = 0, bits = 0;
  for (const b of bytes) { acc |= b << bits; bits += 8; while (bits >= 7) { out.push(acc & 0x7f); acc >>>= 7; bits -= 7; } }
  if (bits > 0) out.push(acc & 0x7f);
  return out;
}
export function from7(sevens) {
  const out = []; let acc = 0, bits = 0;
  for (const s of sevens) { acc |= (s & 0x7f) << bits; bits += 7; while (bits >= 8) { out.push(acc & 0xff); acc >>>= 8; bits -= 8; } }
  return out;
}

/** Entero sin signo → n bytes little-endian (admite direcciones con el bit 31). */
export const le = (v, n) => { let x = Number(v) >>> 0; const out = []; for (let i = 0; i < n; i++) { out.push(x & 0xff); x = Math.floor(x / 256); } return out; };
export const sysex = (cmd, payload = []) => [0xf0, ...to7(packet(cmd, payload)), 0xf7];

/** Órdenes. */
export const identify = () => sysex(0x11);
export const status = () => sysex(0x12);
export const readMem = (type, addr, len) => sysex(0x23, [type, ...le(addr, 4), ...le(len, 3)]);
export const writeMem = (type, addr, data) => sysex(0x22, [type, ...le(addr, 4), ...le(data.length, 3), ...data]);
/** 0x21: borra un sector de 4 KB de la memoria permanente (solo se usa en la zona de las IR). */
export const eraseMem = (type, addr) => sysex(0x21, [type, ...le(addr, 4)]);
/** 0x24: CubeSuite la manda tras escribir una IR (tipo, dirección, valor de 4 bytes; la pedalera confirma). */
export const memCheck = (type, addr, value) => sysex(0x24, [type, ...le(addr, 4), ...le(value, 4)]);

/**
 * Mensaje recibido (F0 … F7) → { cmd, payload, ok } o null si no es de la pedalera.
 * ok: la suma de comprobación cuadra.
 */
export function parse(data) {
  const raw = [...data];
  if (raw[0] !== 0xf0 || raw[raw.length - 1] !== 0xf7) return null;
  const p = from7(raw.slice(1, -1));
  if (p[0] !== 0x00 || p[1] !== 0x59) return null;
  const len = p[3] | (p[4] << 8) | (p[5] << 16);
  const payload = p.slice(6, 6 + len);
  const chk = p[6 + len];
  return { cmd: p[2], payload, ok: payload.length === len && (len ? checksum(payload) === chk : true) };
}

/** Respuesta a una lectura (0x23): { type, addr, data }. */
export function readReply(payload) {
  const type = payload[0];
  const addr = (payload[1] | (payload[2] << 8) | (payload[3] << 16) | (payload[4] << 24)) >>> 0;
  const len = payload[5] | (payload[6] << 8) | (payload[7] << 16);
  return { type, addr, data: payload.slice(8, 8 + len) };
}
