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

  // ── Piezas comunes ─────────────────────────────────────────────────────
  function slider(scope, k, label, min, max, step, v, fmt) {
    return `<div class="ctl"><label>${esc(label)}<output data-out="${scope}.${k}">${esc(fmt(v))}</output></label>
      <input type="range" data-scope="${scope}" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}" aria-label="${esc(label)}"></div>`;
  }
  const FMT = {};
  const SUB = {};                        // texto bajo cada miniatura, se recalcula al mover un control

  // Miniaturas: dibujo propio con CSS (pedal, ampli, gabinete), con el color de cada bloque.
  const AMP_PANEL = { brit: '#c9a24a', american: '#c9ced2', tweed: '#d9b979', copper: '#b87443', metal: '#7d8288', cream: '#e8dfc8' };
  function art(kind, o = {}) {
    if (kind === 'amp') return `<span class="g g-amp" data-c="${o.panel || AMP_PANEL.brit}"><span class="ap"><i></i><i></i><i></i><i></i></span><span class="grill"></span><i class="led"></i></span>`;
    if (kind === 'cab') return `<span class="g g-cab"><span class="spk"></span><i class="led"></i></span>`;
    const knobs = `<span class="kn">${'<i></i>'.repeat(o.knobs || 2)}</span>`;
    const face = kind === 'eq' ? '<span class="eqs"><i></i><i></i><i></i><i></i></span>' : knobs;
    return `<span class="g g-stomp${o.empty ? ' vacant' : ''}" data-c="${o.color || '#5b6770'}"${o.ink ? ` data-ink="${o.ink}"` : ''}><i class="led"></i>${face}<em>${esc(o.label || '')}</em><i class="fsw"></i></span>`;
  }
  function tile({ id, name, kind, look, on, sel, movable, empty }) {
    return `<button type="button" class="t${sel ? ' sel' : ''}${on ? ' on' : ' off'}${movable ? ' mv' : ''}${empty ? ' vacant' : ''}" data-pick="${id}" aria-pressed="${!!sel}" aria-label="${esc(name)}">
      ${art(kind, look)}<b>${esc(name)}</b><small data-sub="${id}">${esc(SUB[id] ? SUB[id]() : '')}</small></button>`;
  }
  function editor({ id, name, title, kind, look, sw, body, moves }) {
    return `<section class="ed" data-ed="${id}">
      <div class="ed-head">${art(kind, look)}<div class="ed-t"><b>${esc(name)}</b><small data-sub="${id}">${esc(title || (SUB[id] ? SUB[id]() : ''))}</small></div>
        ${sw ? `<button type="button" class="sw${sw.on ? ' on' : ''}" data-sw="${id}" aria-pressed="${!!sw.on}" aria-label="Encender o apagar ${esc(name)}"${sw.disabled ? ' disabled' : ''}></button>` : ''}</div>
      <div class="ed-body">${body}</div>${moves || ''}</section>`;
  }
  const board = (tiles, hint, n) => `<div class="hint"><b>Cadena</b><span>${hint}</span></div><div class="board${n === 5 ? ' n5' : ''}" data-board>${tiles}</div>`;

  // ── Modo portátil ──────────────────────────────────────────────────────
  const LT = {
    input: { color: '#7b858c', knobs: 2, label: 'In' },
    pedal: { color: '#3f9b5a', knobs: 3 },
    amp: {}, cab: {},
    eq: { color: '#4f7fd9' },
  };
  const ltSwKey = { input: 'gateOn', pedal: 'pedalOn', pedal2: 'pedal2On', pedal3: 'pedal3On', amp: 'ampOn', cab: 'cabOn' };
  const ltKind = (id) => (id === 'amp' ? 'amp' : id === 'cab' ? 'cab' : id === 'eq' ? 'eq' : 'stomp');
  function ltLook(id) {
    const b = st.laptop.blocks[id], l = b.look || {};
    if (id === 'amp') return { panel: AMP_PANEL[l.amp] };
    if (id === 'input' || id === 'eq') return { ...LT[id], label: id === 'eq' ? 'EQ' : 'In' };
    if (id === 'cab') return {};
    return { color: b.loaded ? l.color || LT.pedal.color : '#3a3d40', ink: l.ink, knobs: 3, empty: !b.loaded, label: b.loaded ? (l.title || b.model || '').split(' ')[0] : '' };
  }
  function laptopView() {
    const L = st.laptop, p = L.p, R = L.ranges;
    const rng = (k, label, fmt = fmtDb) => { FMT['lt.' + k] = fmt; return slider('lt', k, label, R[k][0], R[k][1], k === 'gate' ? 1 : 0.5, p[k], fmt); };
    const ids = ['input', ...L.order];
    if (!ids.includes(ui.open.laptop)) ui.open.laptop = L.order.includes('amp') ? 'amp' : ids[0];
    const selId = ui.open.laptop;
    for (const id of ids) {
      const b = L.blocks[id];
      SUB[id] = () => (id === 'input' ? (p.gateOn ? 'Puerta ' + Math.round(p.gate) + ' dB' : 'Sin puerta') : id === 'eq' ? 'Vol ' + fmtDb(p.volume) : b.loaded ? (b.look?.title || b.model) : 'Vacío');
    }
    const panels = {
      input: () => `${rng('input', 'Entrada')}${rng('gate', 'Umbral de la puerta', (v) => Math.round(v) + ' dB')}`,
      pedal: () => (L.blocks.pedal.loaded ? rng('pedalLevel', 'Nivel') : '<p>Sin modelo. Carga un .nam de pedal desde la biblioteca de CubeRig en el PC.</p>'),
      pedal2: () => rng('pedal2Level', 'Nivel'),
      pedal3: () => rng('pedal3Level', 'Nivel'),
      amp: () => (L.blocks.amp.loaded ? rng('ampLevel', 'Nivel') : '<p>Sin modelo. Carga un .nam de amplificador en CubeRig en el PC.</p>'),
      cab: () => `<p>${L.blocks.cab.loaded ? 'IR completa, sin el límite de la pedalera. Apágalo si el modelo del ampli ya trae gabinete.' : 'Sin IR. Carga un WAV en CubeRig en el PC.'}</p>`,
      eq: () => `<div class="two">${rng('bass', 'Graves')}${rng('mid', 'Medios')}${rng('treble', 'Agudos')}${rng('presence', 'Presencia')}</div>${rng('volume', 'Volumen')}`,
    };
    const tiles = ids.map((id) => { const b = L.blocks[id]; return tile({ id, name: b.name, kind: ltKind(id), look: ltLook(id), on: id === 'eq' || b.on, sel: id === selId, movable: id !== 'input', empty: !b.loaded }); }).join('');
    const sb = L.blocks[selId], idx = L.order.indexOf(selId);
    const moves = selId === 'input' ? '' : `<div class="moves"><button type="button" data-move="-1" data-of="${selId}"${idx <= 0 ? ' disabled' : ''}>‹ Antes</button><button type="button" data-move="1" data-of="${selId}"${idx === L.order.length - 1 ? ' disabled' : ''}>Después ›</button></div>`;
    const ed = editor({ id: selId, name: sb.name, kind: ltKind(selId), look: ltLook(selId), body: panels[selId] ? panels[selId]() : '', moves,
      sw: ltSwKey[selId] ? { on: p[ltSwKey[selId]] && (selId === 'input' || sb.loaded), disabled: selId !== 'input' && !sb.loaded } : null });
    const power = !L.engine ? '<p class="notice">El motor de audio no está disponible en el PC.</p>'
      : `<div class="power"><button type="button" class="pw${L.running ? ' on' : ''}" data-power${L.starting ? ' disabled' : ''} aria-label="${L.running ? 'Parar audio' : 'Encender audio'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5v7.5"/><path d="M6.6 6.8a7.5 7.5 0 1 0 10.8 0"/></svg></button>
        <div class="pw-r"><div class="pw-t">${L.starting ? 'Arrancando…' : L.running ? 'Audio encendido' : 'Audio parado'}<span class="lat" data-lat>${esc(L.latency || '')}</span></div>
        <div class="meters"><div class="meter">In<div><i data-meter="in"></i></div></div><div class="meter">Out<div><i data-meter="out"></i></div></div></div></div></div>`;
    const SC = L.scenes;
    const scenes = SC ? `<div class="hint"><b>Escena</b>${SC.names.length > 3
        ? `<div class="bank"><button type="button" data-bank="-1" aria-label="Banco anterior">‹</button><span>Banco <b>${Math.floor(SC.active / 3) + 1}</b> de ${SC.names.length / 3}</span><button type="button" data-bank="1" aria-label="Banco siguiente">›</button></div>`
        : `<span>${SC.footswitches ? 'Footswitches A · B · C' : 'Pisa A, B o C en la pedalera'}</span>`}</div>
      <div class="presets">${SC.names.slice(Math.floor(SC.active / 3) * 3, Math.floor(SC.active / 3) * 3 + 3).map((n, j) => { const i = Math.floor(SC.active / 3) * 3 + j; return `<button type="button" data-scene="${i}" class="${i === SC.active ? 'on' : ''}"><b>${'ABC'[j]}</b><span>${esc(n)}</span></button>`; }).join('')}</div>` : '';
    return `<div class="cols"><div class="col-a"><div class="only-port">${power}</div>${scenes}${board(tiles, 'Toca para editar · mantén pulsado para mover', ids.length)}</div><div class="col-b"><div class="only-land">${power}</div>${ed}</div></div>`;
  }

  // ── Modo pedalera ──────────────────────────────────────────────────────
  const SW_NAME = { sw1: 'Drive', sw2: 'FX', sw3: 'Amb' };
  const PD_PANEL = ['american', 'american', 'tweed', 'brit', 'metal', 'brit', 'metal', 'copper', 'cream'];
  function pedalView() {
    const D = st.pedal, P = D.presets[D.cur], PR = D.params;
    const rng = (k, label, fmt = (v) => String(v)) => { FMT['pd.' + k] = fmt; return slider('pd', k, label || PR[k].name, PR[k].min, PR[k].max, 1, P[k], fmt); };
    const opts = (k, list) => `<div class="opts">${list.map((n, i) => `<button type="button" data-set="${k}" data-v="${i}" class="${P[k] === i ? 'on' : ''}">${esc(n)}</button>`).join('')}</div>`;
    const panels = {
      amp: () => `${opts('type', D.models)}<div class="two">${rng('gain')}${rng('tone')}</div>${rng('volume')}`,
      cab: () => opts('ir', D.cabs),
      mod: () => rng('mod', 'Modulación', modLabel),
      delay: () => `${rng('time')}<div class="two">${rng('fb')}${rng('mix')}</div>`,
      reverb: () => rng('reverb'),
    };
    const cur = () => D.presets[D.cur];
    SUB.amp = () => D.models[cur().type];
    SUB.cab = () => D.cabs[cur().ir];
    SUB.mod = () => modLabel(cur().mod);
    SUB.delay = () => `Tiempo ${cur().time} · Rep. ${cur().fb}`;
    SUB.reverb = () => `Nivel ${cur().reverb}`;
    const kind = (e) => (e.id === 'amp' ? 'amp' : e.id === 'cab' ? 'cab' : 'stomp');
    const look = (e) => (e.id === 'amp' ? { panel: AMP_PANEL[PD_PANEL[P.type]] } : { color: e.color, knobs: e.id === 'delay' ? 3 : 1, label: e.name });
    if (!D.effects.some((e) => e.id === ui.open.pedal)) ui.open.pedal = 'amp';
    const sel = D.effects.find((e) => e.id === ui.open.pedal);
    const shared = D.effects.filter((x) => x.sw === sel.sw && x.id !== sel.id).map((x) => x.name).join(', ');
    const tiles = D.effects.map((e) => tile({ id: e.id, name: e.name, kind: kind(e), look: look(e), on: !!P[e.sw], sel: e === sel })).join('');
    const ed = editor({ id: sel.id, name: sel.name, kind: kind(sel), look: look(sel), sw: { on: !!P[sel.sw] },
      body: `${panels[sel.id]()}<p>${shared ? `Interruptor ${SW_NAME[sel.sw]}: se enciende y apaga junto con ${esc(shared)}.` : `Interruptor ${SW_NAME[sel.sw]} de la pedalera.`}</p>` });
    return `<div class="cols"><div class="col-a">${D.connected ? '' : '<p class="notice">La pedalera no está conectada al PC: los cambios se ven, pero no suenan.</p>'}
      <div class="presets">${D.names.map((n, i) => `<button type="button" data-preset="${i}" class="${i === D.cur ? 'on' : ''}"><b>${'ABC'[i]}</b><span>${esc(n)}</span></button>`).join('')}</div>
      ${D.dirty ? `<div class="savebar"><span>Cambios sin guardar</span><button type="button" class="btn btn-save${armed() ? ' armed' : ''}" data-save${D.connected ? '' : ' disabled'}>${armed() ? 'Toca otra vez para confirmar' : 'Guardar en la pedalera'}</button></div>` : ''}
      ${board(tiles, 'Toca un efecto para editarlo', D.effects.length)}</div><div class="col-b">${ed}</div></div>`;
  }

  // ── Pintado: estructura solo si cambió; valores siempre (sin romper un gesto) ──
  function paint() {
    if (!st || dragging) return;
    const mode = st.mode;
    document.querySelectorAll('#modes [data-mode]').forEach((b) => { b.classList.toggle('on', b.dataset.mode === mode); b.setAttribute('aria-selected', b.dataset.mode === mode); });
    let key;
    if (mode === 'laptop') {
      const L = st.laptop;
      key = JSON.stringify(['lt', L.scenes, L.order, ui.open.laptop, L.running, L.starting, L.engine, L.latency ? 1 : 0, L.blocks, L.p.gateOn, L.p.pedalOn, L.p.pedal2On, L.p.pedal3On, L.p.ampOn, L.p.cabOn]);
    } else {
      const D = st.pedal, P = D.presets[D.cur];
      key = JSON.stringify(['pd', D.cur, D.names, ui.open.pedal, D.connected, D.dirty, armed(), P.type, P.ir, P.sw1, P.sw2, P.sw3]);
    }
    if (key !== structKey) {
      structKey = key; app.innerHTML = (mode === 'laptop' ? laptopView() : pedalView()) + '<p class="foot">Los cambios se aplican al momento en CubeRig.</p>';
      // Colores y rellenos por código: la política de seguridad de la página no deja estilos en línea.
      app.querySelectorAll('[data-c]').forEach((c) => c.style.setProperty('--c', c.dataset.c));
      app.querySelectorAll('[data-ink]').forEach((c) => c.style.setProperty('--ink', c.dataset.ink));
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
    subs();
    if (st.mode === 'laptop') {
      const m = st.laptop.meter;
      for (const k of ['in', 'out']) app.querySelectorAll(`[data-meter="${k}"]`).forEach((i) => { i.style.transform = `scaleX(${m ? Math.max(0, Math.min(1, (m[k] + 60) / 60)) : 0})`; });
      app.querySelectorAll('[data-lat]').forEach((l) => { l.textContent = st.laptop.latency || ''; });
    }
  }
  function subs() { app.querySelectorAll('[data-sub]').forEach((s) => { const f = SUB[s.dataset.sub]; if (!f) return; const t = f(); if (s.textContent !== t) s.textContent = t; }); }
  function fillRange(r) { r.style.setProperty('--p', ((r.value - r.min) / (r.max - r.min)) * 100 + '%'); }

  // ── Gestos ─────────────────────────────────────────────────────────────
  app.addEventListener('input', (e) => {
    const r = e.target; if (r.type !== 'range') return;
    const id = r.dataset.scope + '.' + r.dataset.k, v = +r.value;
    hold[id] = Date.now(); fillRange(r);
    const o = app.querySelector(`[data-out="${id}"]`); if (o) o.textContent = FMT[id] ? FMT[id](v) : v;
    if (r.dataset.scope === 'lt') { st.laptop.p[r.dataset.k] = v; sendThrottled(id, { t: 'lt.set', k: r.dataset.k, v }); }
    else { st.pedal.presets[st.pedal.cur][r.dataset.k] = v; sendThrottled(id, { t: 'pd.set', i: st.pedal.cur, k: r.dataset.k, v }); }
    subs();
  });
  let justDragged = 0;
  app.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t || !st) return;
    if (t.dataset.pick) { if (Date.now() - justDragged < 400) return; const m = st.mode; if (ui.open[m] !== t.dataset.pick) { ui.open[m] = t.dataset.pick; paint(); } return; }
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

  // Mantener pulsada una miniatura (modo portátil) la levanta: sigue al dedo y al soltarla
  // se coloca donde marca la raya. La entrada no se mueve.
  let lift = null;
  app.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('.t.mv'); if (!t || !st || st.mode !== 'laptop') return;
    const x0 = e.clientX, y0 = e.clientY, pid = e.pointerId;
    const timer = setTimeout(() => startLift(t, x0, y0, pid), 320);
    const cancel = (ev) => { if (ev.type !== 'pointermove' || Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) { clearTimeout(timer); off(); } };
    const off = () => { window.removeEventListener('pointermove', cancel); window.removeEventListener('pointerup', cancel); window.removeEventListener('pointercancel', cancel); };
    window.addEventListener('pointermove', cancel); window.addEventListener('pointerup', cancel); window.addEventListener('pointercancel', cancel);
  });
  function startLift(t, x0, y0, pid) {
    const tiles = [...app.querySelectorAll('.t.mv')], from = tiles.indexOf(t); if (from < 0) return;
    dragging = true; t.classList.add('lift'); if (navigator.vibrate) navigator.vibrate(10);
    try { t.setPointerCapture(pid); } catch (_) {}
    const centers = tiles.map((b) => { const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    lift = { t, from, to: from, tiles };
    const move = (ev) => {
      t.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px) scale(1.06)`;
      const cx = centers[from][0] + ev.clientX - x0, cy = centers[from][1] + ev.clientY - y0;
      let best = from, bd = Infinity; centers.forEach(([x, y], i) => { const d = Math.hypot(x - cx, y - cy); if (d < bd) { bd = d; best = i; } });
      lift.to = best;
      tiles.forEach((b, i) => { b.classList.toggle('drop-before', i === best && best < from); b.classList.toggle('drop-after', i === best && best > from); });
    };
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      window.removeEventListener('touchmove', block, { passive: false });
      tiles.forEach((b) => { b.style.transform = ''; b.classList.remove('lift', 'drop-before', 'drop-after'); });
      dragging = false; justDragged = Date.now();
      const { to } = lift; lift = null;
      if (to !== from) { const o = [...st.laptop.order]; const [id] = o.splice(from, 1); o.splice(to, 0, id); structKey = ''; setOrder(o); if (navigator.vibrate) navigator.vibrate(12); }
      else paint();
    };
    const block = (ev) => ev.preventDefault();
    window.addEventListener('touchmove', block, { passive: false });
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  }
  app.addEventListener('contextmenu', (e) => { if (e.target.closest('.t')) e.preventDefault(); });

  if (!KEY) { app.innerHTML = '<p class="empty">Abre esta página escaneando el código QR de CubeRig.</p>'; return; }
  connect();
})();
