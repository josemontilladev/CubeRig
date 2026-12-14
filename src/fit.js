// Ajusta el tamaño de la cadena al hueco del tablero: en pantallas pequeñas los pedales
// encogen (sin bajar del 45 %, a partir de ahí se desplaza) y en las grandes crecen hasta 1,7×.
export function fitChain(board, chain) {
  if (!board || !chain || board.offsetParent === null) return;
  chain.style.zoom = '1';
  const w = chain.offsetWidth, h = chain.offsetHeight, bw = board.clientWidth, bh = board.clientHeight;
  if (!w || !h || !bw || !bh) return;
  const z = Math.max(0.45, Math.min(1.7, bw / w, (bh * 0.94) / h));
  const zz = Math.floor(z * 100) / 100;
  chain.style.zoom = String(zz);
  // Los rótulos de la vista «Pedales» compensan el zoom: se leen igual con la tabla grande o pequeña.
  chain.style.setProperty('--unzoom', String(1 / zz));
}
