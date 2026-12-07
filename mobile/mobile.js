// CubeRig en el móvil: recibe el estado de la app del PC en directo y le manda órdenes.
// Sin dependencias. La clave va en la URL del QR (?k=…) y se usa en cada petición.
(() => {
  'use strict';
  const KEY = new URLSearchParams(location.search).get('k') || '';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const app = $('#app');

  let st = null;                         // último estado recibido
  const ui = { open: { laptop: null, pedal: null } };
  let saveAt = 0; const armed = () => Date.now() - saveAt < 3000;
  const hold = {};                       // ajustes que el dedo está moviendo: no se pisan con lo que llega
  let structKey = '', dragging = false;

  // ── Conexión ───────────────────────────────────────────────────────────
  function conn(cls, text) { const c = $('#conn'); c.className = 'conn ' + cls; c.lastElementChild.textContent = text; }
  function connect() {
    const es = new EventSource('/api/events?k=' + encodeURIComponent(KEY));
    es.onopen = () => conn('on', 'Conectado');
    es.onerror = () => conn('off', 'Reconectando…');
    es.onmessage = (e) => { try { st = JSON.parse(e.data); } catch (_) { return; } paint(); };
  }
  let pending = Promise.resolve();
  function send(cmd) {
    pending = pending.then(() => fetch('/api/cmd?k=' + encodeURIComponent(KEY), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) })
      .then((r) => { if (r.status === 403) conn('off', 'Enlace caducado: escanea el QR otra vez'); }).catch(() => conn('off', 'Sin conexión con el PC')));
  }
  // Un deslizador manda como mucho una orden cada 40 ms; la última siempre llega.
  const throttles = {};
  function sendThrottled(id, cmd) {
    const t = throttles[id] || (throttles[id] = { last: 0, timer: 0, cmd: null });
    t.cmd = cmd;
    const now = Date.now();
    if (now - t.last >= 40) { t.last = now; send(cmd); return; }
    clearTimeout(t.timer);
    t.timer = setTimeout(() => { t.last = Date.now(); send(t.cmd); }, 40 - (now - t.last));
  }

  // ── Formatos ───────────────────────────────────────────────────────────
  const num = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',');
  const fmtDb = (v) => (v > 0 ? '+' : '') + num(v) + ' dB';
  const modLabel = (v) => (v < 7 ? 'Chorus ' + (7 - v) : v > 8 ? 'Phaser ' + (v - 8) : 'Apagada');
  const ICON = {
    grip: '<svg viewBox="0 0 20 20" aria-hidden="true"><g fill="currentColor"><circle cx="7" cy="5" r="1.6"/><circle cx="13" cy="5" r="1.6"/><circle cx="7" cy="10" r="1.6"/><circle cx="13" cy="10" r="1.6"/><circle cx="7" cy="15" r="1.6"/><circle cx="13" cy="15" r="1.6"/></g></svg>',
    chev: '<svg class="chev" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  // ── Piezas comunes ─────────────────────────────────────────────────────
  function slider(scope, k, label, min, max, step, v, fmt) {
    return `<div class="ctl"><label>${esc(label)}<output data-out="${scope}.${k}">${esc(fmt(v))}</output></label>
      <input type="range" data-scope="${scope}" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}" aria-label="${esc(label)}"></div>`;
  }
  const FMT = {};
  function block({ id, name, sub, color, movable, sw, open, panel, off }) {
    return `<section class="blk${open ? ' open' : ''}${off ? ' off' : ''}" data-id="${id}">
      <div class="row">
        ${movable == null ? '' : `<button type="button" class="handle${movable ? '' : ' fixed'}" ${movable ? 'aria-label="Arrastra para mover ' + esc(name) + '"' : 'tabindex="-1" aria-hidden="true"'}>${ICON.grip}</button>`}
        <button type="button" class="row-main" data-open="${id}" aria-expanded="${!!open}"><i class="chip" data-c="${color}"></i><span><b>${esc(name)}</b><small>${esc(sub || '')}</small></span>${ICON.chev}</button>
        ${sw ? `<button type="button" class="sw${sw.on ? ' on' : ''}" data-sw="${id}" aria-pressed="${!!sw.on}" aria-label="Encender o apagar ${esc(name)}"${sw.disabled ? ' disabled' : ''}></button>` : '<span class="sw-gap"></span>'}
      </div>
      <div class="panel">${open ? panel() : ''}</div></section>`;
  }

  // ── Modo portátil ──────────────────────────────────────────────────────
  const LT = {
    input: { color: '#5b6770', desc: 'Nivel de la guitarra y puerta de ruido.' },
    pedal: { color: '#3f9b5a', desc: 'Pedal capturado con NAM (overdrive, distorsión, fuzz…).' },
    amp: { color: '#e8a93a', desc: 'Amplificador NAM.' },
    cab: { color: '#8f7a64', desc: 'Gabinete: la IR que cargaste en el PC.' },
    eq: { color: '#7a6bd0', desc: 'Ecualizador final y volumen de salida.' },
  };
  const ltSwKey = { input: 'gateOn', pedal: 'pedalOn', pedal2: 'pedal2On', pedal3: 'pedal3On', amp: 'ampOn', cab: 'cabOn' };
  function laptopView() {
    const L = st.laptop, p = L.p, R = L.ranges;
    const rng = (k, label, fmt = fmtDb) => { FMT['lt.' + k] = fmt; return slider('lt', k, label, R[k][0], R[k][1], k === 'gate' ? 1 : 0.5, p[k], fmt); };
    const panels = {
      input: () => `${rng('input', 'Entrada')}${rng('gate', 'Umbral de la puerta', (v) => Math.round(v) + ' dB')}`,
      pedal: () => (L.blocks.pedal.loaded ? rng('pedalLevel', 'Nivel') : '<p>Sin modelo. Arrastra un .nam de pedal a CubeRig en el PC.</p>'),
      pedal2: () => rng('pedal2Level', 'Nivel'),
      pedal3: () => rng('pedal3Level', 'Nivel'),
      amp: () => (L.blocks.amp.loaded ? rng('ampLevel', 'Nivel') : '<p>Sin modelo. Arrastra un .nam de amplificador a CubeRig en el PC.</p>'),
      cab: () => `<p>${L.blocks.cab.loaded ? 'IR completa, sin el límite de la pedalera. Apágalo si el modelo del ampli ya trae gabinete.' : 'Sin IR. Arrastra un WAV a CubeRig en el PC.'}</p>`,
      eq: () => `${rng('bass', 'Graves')}${rng('mid', 'Medios')}${rng('treble', 'Agudos')}${rng('presence', 'Presencia')}${rng('volume', 'Volumen')}`,
    };
    const one = (id, movable) => {
      const b = L.blocks[id], idx = L.order.indexOf(id);
      const sub = id === 'input' ? (p.gateOn ? 'Puerta encendida' : 'Puerta apagada') : id === 'eq' ? 'Tono y volumen' : b.loaded ? b.model : 'Vacío';
      const open = ui.open.laptop === id;
      const panel = () => `${panels[id]()}${movable ? `<div class="moves"><button type="button" data-move="-1" data-of="${id}"${idx === 0 ? ' disabled' : ''}>Mover antes</button><button type="button" data-move="1" data-of="${id}"${idx === L.order.length - 1 ? ' disabled' : ''}>Mover después</button></div>` : ''}`;
      return block({ id, name: b.name, sub, color: (LT[id] || LT.pedal).color, movable, open, panel, off: id !== 'eq' && !b.on,
        sw: ltSwKey[id] ? { on: p[ltSwKey[id]] && (id === 'input' || b.loaded), disabled: id !== 'input' && !b.loaded } : null });
    };
    const power = !L.engine ? '<p class="notice">El motor de audio no está disponible en el PC.</p>'
      : `<div class="power"><button type="button" class="btn ${L.running ? 'btn-stop' : 'btn-primary'}" data-power${L.starting ? ' disabled' : ''}>${L.starting ? 'Arrancando…' : L.running ? 'Parar audio' : 'Encender audio'}</button>
        <div class="meters"><div class="meter">In<div><i data-meter="in"></i></div></div><div class="meter">Out<div><i data-meter="out"></i></div></div></div>
        <div class="lat" data-lat>${esc(L.latency || (L.running ? '' : 'Audio parado'))}</div></div>`;
    const SC = L.scenes;
    // Igual que en el escritorio: pestañas A · B · C (el footswitch que las elige) y el banco, compacto, a la derecha.
    const scenes = SC ? `<div class="hint"><b>Escena</b>${SC.names.length > 3
        ? `<div class="bank"><button type="button" data-bank="-1" aria-label="Banco anterior">‹</button><span>Banco <b>${Math.floor(SC.active / 3) + 1}</b> de ${SC.names.length / 3}</span><button type="button" data-bank="1" aria-label="Banco siguiente">›</button></div>`
        : `<span>${SC.footswitches ? 'Footswitches A · B · C' : 'Pisa A, B o C en la pedalera'}</span>`}</div>
      <div class="presets">${SC.names.slice(Math.floor(SC.active / 3) * 3, Math.floor(SC.active / 3) * 3 + 3).map((n, j) => { const i = Math.floor(SC.active / 3) * 3 + j; return `<button type="button" data-scene="${i}" class="${i === SC.active ? 'on' : ''}"><b>${'ABC'[j]}</b><span>${esc(n)}</span></button>`; }).join('')}</div>` : '';
    return `${power}${scenes}
      <div class="hint"><b>Cadena</b><span>Arrastra ⠿ para cambiar el orden</span></div>
      <div class="chain" data-chain="laptop"><div class="end">Guitarra</div>${one('input', false)}${L.order.map((id) => one(id, true)).join('')}<div class="end">Salida</div></div>`;
  }

  // ── Modo pedalera ──────────────────────────────────────────────────────
  const SW_NAME = { sw1: 'Drive', sw2: 'FX', sw3: 'Amb' };
  function pedalView() {
    const D = st.pedal, P = D.presets[D.cur], PR = D.params;
    const rng = (k, label, fmt = (v) => String(v)) => { FMT['pd.' + k] = fmt; return slider('pd', k, label || PR[k].name, PR[k].min, PR[k].max, 1, P[k], fmt); };
    const opts = (k, list) => `<div class="opts">${list.map((n, i) => `<button type="button" data-set="${k}" data-v="${i}" class="${P[k] === i ? 'on' : ''}">${esc(n)}</button>`).join('')}</div>`;
    const panels = {
      amp: () => `${opts('type', D.models)}${rng('gain')}${rng('tone')}${rng('volume')}`,
      cab: () => opts('ir', D.cabs),
      mod: () => rng('mod', 'Modulación', modLabel),
      delay: () => `${rng('time')}${rng('fb')}${rng('mix')}`,
      reverb: () => rng('reverb'),
    };
    const shared = (e) => D.effects.filter((x) => x.sw === e.sw && x.id !== e.id).map((x) => x.name).join(', ');
    const sub = (e) => (e.id === 'amp' ? `${D.models[P.type]} · ganancia ${P.gain}` : e.id === 'cab' ? D.cabs[P.ir] : e.id === 'mod' ? modLabel(P.mod) : e.id === 'delay' ? `Tiempo ${P.time} · repeticiones ${P.fb}` : `Cantidad ${P.reverb}`);
    const list = D.effects.map((e) => block({ id: e.id, name: e.name, sub: sub(e), color: e.color, movable: null, open: ui.open.pedal === e.id, off: !P[e.sw],
      sw: { on: !!P[e.sw] }, panel: () => `${panels[e.id]()}<p>${shared(e) ? `Interruptor ${SW_NAME[e.sw]}: se enciende y apaga junto con ${esc(shared(e))}.` : `Interruptor ${SW_NAME[e.sw]} de la pedalera.`}</p>` })).join('');
    return `${D.connected ? '' : '<p class="notice">La pedalera no está conectada al PC: los cambios se ven, pero no suenan.</p>'}
      <div class="presets">${D.names.map((n, i) => `<button type="button" data-preset="${i}" class="${i === D.cur ? 'on' : ''}"><b>${'ABC'[i]}</b><span>${esc(n)}</span></button>`).join('')}</div>
      ${D.dirty ? `<div class="savebar"><span>Cambios sin guardar</span><button type="button" class="btn btn-save${armed() ? ' armed' : ''}" data-save${D.connected ? '' : ' disabled'}>${armed() ? 'Toca otra vez para confirmar' : 'Guardar en la pedalera'}</button></div>` : ''}
      <div class="hint"><b>Efectos</b><span>En la pedalera el orden es fijo</span></div>
      <div class="chain">${list}</div>`;
  }

  // ── Pintado: estructura solo si cambió; valores siempre (sin romper un gesto) ──
  function paint() {
    if (!st || dragging) return;
    const mode = st.mode;
    document.querySelectorAll('#modes [data-mode]').forEach((b) => { b.classList.toggle('on', b.dataset.mode === mode); b.setAttribute('aria-selected', b.dataset.mode === mode); });
    let key;
    if (mode === 'laptop') {
      const L = st.laptop;
      key = JSON.stringify(['lt', L.scenes, L.order, ui.open.laptop, L.running, L.starting, L.engine, L.blocks, L.p.gateOn, L.p.pedalOn, L.p.pedal2On, L.p.pedal3On, L.p.ampOn, L.p.cabOn]);
    } else {
      const D = st.pedal, P = D.presets[D.cur];
      key = JSON.stringify(['pd', D.cur, D.names, ui.open.pedal, D.connected, D.dirty, P.type, P.ir, P.sw1, P.sw2, P.sw3, ui.open.pedal ? null : [P.gain, P.mod, P.time, P.fb, P.reverb]]);
    }
    if (key !== structKey) {
      structKey = key; app.innerHTML = (mode === 'laptop' ? laptopView() : pedalView()) + '<p class="foot">Los cambios se aplican al momento en CubeRig.</p>';
      // Colores y rellenos por código: la política de seguridad de la página no deja estilos en línea.
      app.querySelectorAll('[data-c]').forEach((c) => c.style.setProperty('--c', c.dataset.c));
      app.querySelectorAll('input[type=range]').forEach(fillRange);
    }
    updateValues();
  }
  function updateValues() {
    const now = Date.now();
    app.querySelectorAll('input[type=range]').forEach((r) => {
      const id = r.dataset.scope + '.' + r.dataset.k;
      if (hold[id] && now - hold[id] < 900) return;
      const v = r.dataset.scope === 'lt' ? st.laptop.p[r.dataset.k] : st.pedal.presets[st.pedal.cur][r.dataset.k];
      if (v == null || +r.value === v) return;
      r.value = v; fillRange(r); const o = app.querySelector(`[data-out="${id}"]`); if (o) o.textContent = FMT[id] ? FMT[id](v) : v;
    });
    if (st.mode === 'laptop') {
      const m = st.laptop.meter;
      for (const k of ['in', 'out']) { const i = app.querySelector(`[data-meter="${k}"]`); if (i) i.style.transform = `scaleX(${m ? Math.max(0, Math.min(1, (m[k] + 60) / 60)) : 0})`; }
      const l = app.querySelector('[data-lat]'); if (l) l.textContent = st.laptop.latency || (st.laptop.running ? '' : 'Audio parado');
    }
  }
  function fillRange(r) { r.style.setProperty('--p', ((r.value - r.min) / (r.max - r.min)) * 100 + '%'); }

  // ── Gestos ─────────────────────────────────────────────────────────────
  app.addEventListener('input', (e) => {
    const r = e.target; if (r.type !== 'range') return;
    const id = r.dataset.scope + '.' + r.dataset.k, v = +r.value;
    hold[id] = Date.now(); fillRange(r);
    const o = app.querySelector(`[data-out="${id}"]`); if (o) o.textContent = FMT[id] ? FMT[id](v) : v;
    if (r.dataset.scope === 'lt') { st.laptop.p[r.dataset.k] = v; sendThrottled(id, { t: 'lt.set', k: r.dataset.k, v }); }
    else { st.pedal.presets[st.pedal.cur][r.dataset.k] = v; sendThrottled(id, { t: 'pd.set', i: st.pedal.cur, k: r.dataset.k, v }); }
  });
  app.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t || !st) return;
    if (t.dataset.open) { const m = st.mode; ui.open[m] = ui.open[m] === t.dataset.open ? null : t.dataset.open; paint(); return; }
    if (t.dataset.sw) {
      const id = t.dataset.sw;
      if (st.mode === 'laptop') { const k = ltSwKey[id]; st.laptop.p[k] = !st.laptop.p[k]; st.laptop.blocks[id].on = st.laptop.p[k] && st.laptop.blocks[id].loaded; send({ t: 'lt.set', k, v: st.laptop.p[k] }); }
      else { const D = st.pedal, P = D.presets[D.cur], sw = D.effects.find((x) => x.id === id).sw; P[sw] = P[sw] ? 0 : 1; send({ t: 'pd.set', i: D.cur, k: sw, v: P[sw] }); }
      paint(); return;
    }
    if (t.dataset.set) { const D = st.pedal; D.presets[D.cur][t.dataset.set] = +t.dataset.v; send({ t: 'pd.set', i: D.cur, k: t.dataset.set, v: +t.dataset.v }); paint(); return; }
    if (t.dataset.bank) { send({ t: 'lt.bank', d: +t.dataset.bank }); return; }
    if (t.dataset.scene) { st.laptop.scenes.active = +t.dataset.scene; send({ t: 'lt.scene', i: +t.dataset.scene }); paint(); return; }
    if (t.dataset.preset) { st.pedal.cur = +t.dataset.preset; send({ t: 'pd.preset', i: +t.dataset.preset }); paint(); return; }
    // Guardar pide una segunda pulsación (en 3 s) en vez de una ventana del sistema.
    if (t.hasAttribute('data-save')) { if (armed()) { saveAt = 0; send({ t: 'pd.save' }); } else { saveAt = Date.now(); setTimeout(paint, 3100); } paint(); return; }
    if (t.hasAttribute('data-power')) { st.laptop.starting = !st.laptop.running; send({ t: 'lt.power' }); paint(); return; }
    if (t.dataset.move) {
      const o = [...st.laptop.order], i = o.indexOf(t.dataset.of), j = i + +t.dataset.move;
      if (j < 0 || j >= o.length) return;
      [o[i], o[j]] = [o[j], o[i]]; setOrder(o);
    }
  });
  $('#modes').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (!b || !st) return; st.mode = b.dataset.mode; send({ t: 'mode', mode: b.dataset.mode }); paint(); });
  function setOrder(o) { st.laptop.order = o; send({ t: 'lt.order', order: o }); paint(); }

  // Arrastrar por el asa: el bloque sigue al dedo y los demás le hacen hueco.
  app.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.handle'); if (!h || h.classList.contains('fixed') || !st || st.mode !== 'laptop') return;
    const blk = h.closest('.blk'), chain = blk.parentElement;
    const items = [...chain.querySelectorAll('.blk')].filter((b) => b.dataset.id !== 'input');
    const from = items.indexOf(blk); if (from < 0) return;
    e.preventDefault(); h.setPointerCapture(e.pointerId);
    dragging = true; blk.classList.add('lift');
    const startY = e.clientY, rects = items.map((b) => b.getBoundingClientRect()), gap = 8, hgt = rects[from].height + gap;
    let to = from;
    const move = (ev) => {
      const dy = ev.clientY - startY;
      blk.style.transform = `translateY(${dy}px)`;
      const mid = rects[from].top + rects[from].height / 2 + dy;
      to = from;
      rects.forEach((r, i) => { if (i < from && mid < r.top + r.height / 2) to = Math.min(to, i); if (i > from && mid > r.top + r.height / 2) to = Math.max(to, i); });
      items.forEach((b, i) => { if (b === blk) return; b.style.transform = i >= to && i < from ? `translateY(${hgt}px)` : i <= to && i > from ? `translateY(${-hgt}px)` : ''; });
    };
    const end = () => {
      h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', end); h.removeEventListener('pointercancel', end);
      items.forEach((b) => { b.style.transform = ''; b.classList.remove('lift'); });
      dragging = false;
      if (to !== from) { const o = [...st.laptop.order]; const [id] = o.splice(from, 1); o.splice(to, 0, id); structKey = ''; setOrder(o); if (navigator.vibrate) navigator.vibrate(12); }
      else paint();
    };
    h.addEventListener('pointermove', move); h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
  });

  if (!KEY) { app.innerHTML = '<p class="empty">Abre esta página escaneando el código QR de CubeRig.</p>'; return; }
  connect();
})();
