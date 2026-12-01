/* Тогыз-Аз interactive trail map: 3D panorama + north-up map, sights, GPS, SOS. No dependencies. */
(() => {
  'use strict';
  const T = window.TRAIL || {};
  const A = T.assets || './';
  const NS = 'http://www.w3.org/2000/svg';
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const isDesktop = () => window.matchMedia('(min-width: 900px)').matches;

  function svgEl(tag, attrs = {}, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  let toastTimer;
  function toast(msg, ms = 3500) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  /* ---------------- pan / zoom ---------------- */
  class PanZoom {
    constructor(view, content, w, h, opts) {
      Object.assign(this, { view, content, w, h, opts, s: 1, tx: 0, ty: 0, pointers: new Map(), moved: false });
      this.markers = [];
      view.addEventListener('pointerdown', (e) => this.down(e));
      window.addEventListener('pointermove', (e) => this.move(e), { passive: false });
      window.addEventListener('pointerup', (e) => this.up(e));
      window.addEventListener('pointercancel', (e) => this.up(e));
      view.addEventListener('wheel', (e) => {
        e.preventDefault();
        const r = view.getBoundingClientRect();
        this.zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)), e.clientX - r.left, e.clientY - r.top);
      }, { passive: false });
      view.addEventListener('dblclick', (e) => {
        const r = view.getBoundingClientRect();
        this.zoomAt(1.8, e.clientX - r.left, e.clientY - r.top, true);
      });
      // swallow the click that ends a drag so markers don't open
      view.addEventListener('click', (e) => { if (this.moved) { e.stopPropagation(); e.preventDefault(); } }, true);
    }
    get vw() { return this.view.clientWidth; }
    get vh() { return this.view.clientHeight; }
    // cover: never zoom out past the content's edges (no empty bands around the panorama)
    get minS() {
      const fw = this.vw / this.w, fh = this.vh / this.h;
      return this.opts.cover ? Math.max(fw, fh) : Math.min(fw, fh) * (this.opts.minFactor || 1);
    }
    get maxS() { return this.opts.maxS; }
    clamp() {
      this.s = Math.min(this.maxS, Math.max(this.minS, this.s));
      const cw = this.w * this.s, ch = this.h * this.s, pad = this.opts.pad || 0;
      this.tx = cw + 2 * pad <= this.vw ? (this.vw - cw) / 2 : Math.min(pad, Math.max(this.vw - cw - pad, this.tx));
      // extraBottom: room under an overlay (bottom sheet) so content can be lifted above it
      const xb = this.extraBottom || 0;
      const lo = ch + 2 * pad <= this.vh ? (this.vh - ch) / 2 - xb : this.vh - ch - pad - xb;
      const hi = ch + 2 * pad <= this.vh ? (this.vh - ch) / 2 : pad;
      this.ty = Math.min(hi, Math.max(lo, this.ty));
    }
    apply(animate) {
      if (!this.vw || !this.vh) return; // hidden view: nothing to lay out
      this.clamp();
      this.content.style.transition = animate ? 'transform .35s cubic-bezier(.2,.8,.2,1)' : 'none';
      this.content.style.transform = `translate3d(${this.tx}px,${this.ty}px,0) scale(${this.s})`;
      const k = 1 / this.s;
      this.content.style.setProperty('--k', k);
      for (const m of this.markers) m.setAttribute('transform', `translate(${m._x} ${m._y}) scale(${k})`);
      if (this.opts.onChange) this.opts.onChange(this.s);
    }
    zoomAt(f, cx, cy, animate) {
      const s0 = this.s, s1 = Math.min(this.maxS, Math.max(this.minS, s0 * f));
      this.tx = cx - (cx - this.tx) * (s1 / s0);
      this.ty = cy - (cy - this.ty) * (s1 / s0);
      this.s = s1; this.apply(animate);
    }
    centerOn(x, y, s, animate = true) {
      if (s) this.s = Math.min(this.maxS, Math.max(this.minS, s));
      this.tx = this.vw / 2 - x * this.s;
      this.ty = this.vh / 2 - y * this.s;
      this.apply(animate);
    }
    fitBox(x0, y0, x1, y1, margin = 40, animate = false) {
      const s = Math.min((this.vw - 2 * margin) / (x1 - x0), (this.vh - 2 * margin) / (y1 - y0));
      this.centerOn((x0 + x1) / 2, (y0 + y1) / 2, s, animate);
    }
    addMarker(g, x, y) { g._x = x; g._y = y; this.markers.push(g); }
    down(e) {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) { this.moved = false; this.start = { x: e.clientX, y: e.clientY }; }
      this.last = this.snapshot();
    }
    snapshot() {
      const p = [...this.pointers.values()];
      if (!p.length) return null;
      const cx = p.reduce((a, b) => a + b.x, 0) / p.length, cy = p.reduce((a, b) => a + b.y, 0) / p.length;
      const d = p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0;
      return { cx, cy, d, n: p.length };
    }
    move(e) {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = this.snapshot(), last = this.last;
      if (!last || now.n !== last.n) { this.last = now; return; }
      if (!this.moved && Math.hypot(e.clientX - this.start.x, e.clientY - this.start.y) > 6) this.moved = true;
      if (!this.moved) return;
      e.preventDefault();
      const r = this.view.getBoundingClientRect();
      this.tx += now.cx - last.cx; this.ty += now.cy - last.cy;
      if (now.n > 1 && last.d > 0) {
        const f = now.d / last.d, cx = now.cx - r.left, cy = now.cy - r.top;
        const s1 = Math.min(this.maxS, Math.max(this.minS, this.s * f));
        this.tx = cx - (cx - this.tx) * (s1 / this.s); this.ty = cy - (cy - this.ty) * (s1 / this.s); this.s = s1;
      }
      this.apply(false);
      this.last = now;
    }
    up(e) {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      this.last = this.snapshot();
      if (!this.pointers.size) setTimeout(() => { this.moved = false; }, 0);
    }
  }

  /* ---------------- drawing helpers ---------------- */
  // keep strokes a constant on-screen width under CSS scaling: width * --k (= 1/scale)
  function fixStrokes(root) {
    root.querySelectorAll('[vector-effect="non-scaling-stroke"], [data-sw]').forEach((e) => {
      const w = e.getAttribute('data-sw') || e.getAttribute('stroke-width') || 1;
      e.removeAttribute('vector-effect');
      e.style.strokeWidth = `calc(var(--k, 1) * ${w}px)`;
    });
  }

  function drawRoutes(svg, routes, key) {
    const g = svgEl('g', {}, svg);
    const order = ['predkov', 'shamanov', 'approach', 'geroev', 'descent'];
    for (const k of order) {
      const r = routes[k]; if (!r) continue;
      const pts = r[key];
      // split into visible / hidden runs (pano only has visibility flags)
      const runs = []; let cur = [], vis = null;
      for (const p of pts) {
        const v = p.length > 2 ? !!p[2] : true;
        if (vis === null || v === vis) cur.push(p); else { cur.push(p); runs.push([vis, cur]); cur = [p]; }
        vis = v;
      }
      if (cur.length) runs.push([vis, cur]);
      for (const [v, run] of runs) {
        if (run.length < 2) continue;
        const d = 'M' + run.map((p) => `${p[0]},${p[1]}`).join('L');
        svgEl('path', { d, class: 'rt-case', 'data-sw': r.main ? 9 : 5, opacity: v ? 0.9 : 0.45 }, g);
        svgEl('path', { d, class: `rt ${r.main ? 'rt--main' : 'rt--other'} ${v ? '' : 'rt--hidden'}`, 'data-sw': r.main ? 5.5 : 2.5 }, g);
      }
    }
    fixStrokes(g);
    return g;
  }

  function sightMarker(pz, svg, s, xy, onClick) {
    const g = svgEl('g', { class: 'mk', 'data-n': s.n, role: 'button', 'aria-label': `${s.n}. ${s.name}` }, svg);
    svgEl('circle', { r: 22, class: 'hit' }, g);
    svgEl('circle', { r: 13, class: 'dot' }, g);
    svgEl('text', { y: 0.5 }, g).textContent = s.n;
    g.addEventListener('click', () => onClick(s.n));
    pz.addMarker(g, xy[0], xy[1]);
    return g;
  }
  function vcMarker(pz, svg, xy) {
    const g = svgEl('g', { class: 'mk-vc' }, svg);
    svgEl('circle', { r: 12 }, g); svgEl('text', { y: 0.5 }, g).textContent = 'В';
    const l = svgEl('text', { x: 18, y: 18, class: 'mk-label' }, g); l.textContent = 'Визит-центр';
    pz.addMarker(g, xy[0], xy[1]);
  }
  function panelMarker(pz, svg, n, xy, isHere) {
    const g = svgEl('g', { class: isHere ? 'mk-here' : 'mk-panel' }, svg);
    if (isHere) {
      svgEl('path', { d: 'M0,0 l-12,-21 a14,14 0 1 1 24,0 z' }, g);
      svgEl('circle', { cx: 0, cy: -30, r: 5 }, g);
      svgEl('rect', { x: 18, y: -50, width: 86, height: 24, rx: 4 }, g);
      svgEl('text', { x: 61, y: -37.5 }, g).textContent = 'ВЫ ЗДЕСЬ';
    } else {
      svgEl('rect', { x: -7, y: -7, width: 14, height: 14, transform: 'rotate(45)' }, g);
      const t = svgEl('text', { x: 0, y: -16, 'text-anchor': 'middle' }, g); t.textContent = `Стенд ${n}`;
    }
    pz.addMarker(g, xy[0], xy[1]);
    return g;
  }


  // Стенд 1 stands at the trail crossroads (sight 4): its marker doubles as sight 4
  const CROSS = 4;
  function addPanelsAndSights(pz, svg, key) {
    for (const s of D.sights) if (s.n !== CROSS) marks[key][s.n] = sightMarker(pz, svg, s, s[key], openCard);
    for (const n of ['1', '2']) {
      const g = panelMarker(pz, svg, n, D.panels[n][key], n === here);
      if (n === '1') {
        g.classList.add('mk'); g.setAttribute('role', 'button');
        g.setAttribute('aria-label', `${CROSS}. ${D.sights[CROSS - 1].name}`);
        g.addEventListener('click', () => openCard(CROSS));
        marks[key][CROSS] = g;
      }
    }
  }

  /* ---------------- app ---------------- */
  let hereSet = null;
  let D, pano, map, view = 'pano', active = null, gpsWatch = null, gpsG = null, gpsFirst = true, lastFix = null;
  const here = ['1', '2'].includes(qs.get('p')) ? qs.get('p') : null;
  const marks = { pano: [], map: [] };

  // photos are optional: a missing photos.json must not stop the map
  let PHOTOS = {};
  const photosReady = fetch(A + 'photos.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  Promise.all([fetch(A + 'data.json').then((r) => r.json()), photosReady])
    .then(([data, photos]) => { PHOTOS = photos || {}; init(data); })
    .catch(() => toast('Не удалось загрузить данные карты. Проверьте связь.', 8000));

  function init(data) {
    D = data;
    buildSheet();
    buildHere();
    buildPano();
    // map is built lazily on first open, but prefetch the base map
    fetch(A + 'map.svg').then((r) => r.text()).then((t) => { D._mapSvg = t; });
    document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
    $('btn-in').addEventListener('click', () => cur().zoomAt(1.6, cur().vw / 2, cur().vh / 2, true));
    $('btn-out').addEventListener('click', () => cur().zoomAt(1 / 1.6, cur().vw / 2, cur().vh / 2, true));
    $('btn-gps').addEventListener('click', toggleGps);
    // legend panel behind the (i) button next to the map-type switch
    const lg = $('legend'), lb = $('btn-legend');
    const setLegend = (open) => { lg.hidden = !open; lb.setAttribute('aria-expanded', String(open)); if (open) $('legend-close').focus(); };
    lb.addEventListener('click', () => setLegend(lg.hidden));
    $('legend-close').addEventListener('click', () => { setLegend(false); lb.focus(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !lg.hidden) { setLegend(false); lb.focus(); } });
    $('stage').addEventListener('pointerdown', (e) => { if (!lg.hidden && !lg.contains(e.target) && !lb.contains(e.target)) setLegend(false); });
    document.querySelector('[data-open="sos"]').addEventListener('click', openSos);
    window.addEventListener('resize', () => { [pano, map].forEach((p) => p && p.apply(false)); sizeCard(); });
    const s = parseInt(qs.get('s'), 10);
    if (s >= 1 && s <= D.sights.length) openCard(s);
    if ('serviceWorker' in navigator && T.sw && location.protocol === 'https:') {
      navigator.serviceWorker.register(T.sw, { scope: T.scope }).catch(() => {});
    }
  }
  const cur = () => (view === 'pano' ? pano : map);

  function buildPano() {
    const { w, h } = D.pano;
    const img = $('pano-img');
    img.width = w; img.height = h;
    img.src = A + D.pano.small;
    const full = new Image();
    full.onload = () => { img.src = full.src; };
    full.src = A + D.pano.src;
    const svg = $('pano-ov');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('width', w); svg.setAttribute('height', h);
    pano = new PanZoom($('view-pano'), $('pano-content'), w, h, { maxS: 2.2, cover: true });
    drawRoutes(svg, D.routes, 'pano');
    vcMarker(pano, svg, D.visitor.pano);
    addPanelsAndSights(pano, svg, 'pano');
    // initial view: fill height; centre on "you are here" or on the route
    pano.s = Math.max(pano.vw / w, pano.vh / h);
    const focus = here ? D.panels[here].pano : [w * 0.5, h * 0.45];
    pano.centerOn(focus[0], focus[1], null, false);
  }

  function buildMap() {
    if (map) return true;
    const { w, h } = D.map;
    const base = $('map-base');
    base.innerHTML = D._mapSvg;
    const bsvg = base.querySelector('svg');
    bsvg.setAttribute('width', w); bsvg.setAttribute('height', h);
    fixStrokes(bsvg);
    const svg = $('map-ov');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('width', w); svg.setAttribute('height', h);
    map = new PanZoom($('view-map'), $('map-content'), w, h, { maxS: 3, minFactor: 1, pad: 0 });
    drawRoutes(svg, D.routes, 'map');
    vcMarker(map, svg, D.visitor.map);
    addPanelsAndSights(map, svg, 'map');
    gpsG = svgEl('g', {}, svg);
    // fit the main route
    const xs = [], ys = [];
    for (const k of ['approach', 'geroev', 'descent']) for (const p of D.routes[k].map) { xs.push(p[0]); ys.push(p[1]); }
    map.fitBox(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 50);
    return true;
  }

  function show(v) {
    if (v === 'map' && !map && !D._mapSvg) { toast('Карта загружается…', 1500); setTimeout(() => show('map'), 600); return; }
    view = v;
    document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === v)));
    $('view-pano').hidden = v !== 'pano';
    $('view-map').hidden = v !== 'map';
    if (v === 'map') buildMap();
    cur().apply(false);
    if (active) highlight(active);
  }

  /* ---------------- sheet, list, card ---------------- */
  function buildSheet() {
    const list = $('list');
    for (const s of D.sights) {
      const li = document.createElement('li');
      const b = document.createElement('button'); b.type = 'button';
      b.innerHTML = `<span class="num">${s.n}</span><b></b><small></small>`;
      b.querySelector('b').textContent = s.name;
      b.querySelector('small').textContent = s.text;
      b.addEventListener('click', () => openCard(s.n));
      li.appendChild(b); list.appendChild(li);
    }
    $('len').textContent = `· лесная дорога ≈${(D.lengths.approach / 1000).toFixed(1)} км, Тропа героев ≈${(D.lengths.geroev / 1000).toFixed(1)} км`;
    $('sheet-peek').textContent = `Что на маршруте · ${D.sights.length} объектов`;
    $('sheet-grip').addEventListener('click', () => setSheet($('sheet').classList.contains('is-open') || $('sheet').classList.contains('is-card') ? 'closed' : 'open'));
    $('card-close').addEventListener('click', closeCard);
    $('card-prev').addEventListener('click', () => openCard(active > 1 ? active - 1 : D.sights.length));
    $('card-next').addEventListener('click', () => openCard(active < D.sights.length ? active + 1 : 1));
    $('card-show').addEventListener('click', () => { focusSight(active); if (!isDesktop()) setSheet('card'); });
    $('call-admin').href = 'tel:' + D.phones.admin;
    $('call-admin').querySelector('b').textContent = D.phones.admin_label;
  }
  function setSheet(state) {
    const sh = $('sheet');
    sh.classList.toggle('is-open', state === 'open');
    sh.classList.toggle('is-card', state === 'card');
    $('sheet-grip').setAttribute('aria-expanded', String(state !== 'closed'));
    if (state === 'card') sizeCard();
  }
  function sizeCard() {
    if (isDesktop()) return;
    const h = $('card').offsetHeight + 64 + 24;
    $('sheet').style.setProperty('--card-h', Math.min(h, window.innerHeight * 0.6) + 'px');
  }
  function openCard(n) {
    const s = D.sights[n - 1]; if (!s) return;
    active = n;
    $('card-num').textContent = n;
    $('card-title').textContent = s.name;
    $('card-text').textContent = s.text;
    $('card-warn').hidden = !s.warn; $('card-warn').textContent = s.warn ? '⚠ ' + s.warn : '';
    $('card-approx').hidden = !s.approx;
    renderPhotos(n);
    $('card').hidden = false; $('list-wrap').hidden = true;
    $('sheet-body').scrollTop = 0;
    highlight(n);
    if (isDesktop()) focusSight(n); else { if (hereSet) hereSet(false); setSheet('card'); requestAnimationFrame(() => focusSight(n)); }
  }
  // photos with author / licence credit (CC BY-SA requires name, licence and a link)
  function renderPhotos(n) {
    const box = $('card-photos');
    box.innerHTML = '';
    for (const p of PHOTOS[n] || []) {
      const fig = document.createElement('figure'); fig.className = 'photo';
      const img = document.createElement('img');
      img.src = A + p.src; img.width = p.w; img.height = p.h; img.decoding = 'async'; // fetched only when the card opens, so no lazy-loading
      img.alt = p.caption || D.sights[n - 1].name;
      // the card grows when the photo arrives: resize the sheet and keep the marker above it
      img.addEventListener('load', () => { sizeCard(); if (active === n && !isDesktop()) focusSight(n); });
      const cap = document.createElement('figcaption');
      if (p.caption) { const c = document.createElement('span'); c.className = 'photo__cap'; c.textContent = p.caption; cap.appendChild(c); }
      const cr = document.createElement('span'); cr.className = 'photo__credit';
      const lic = document.createElement('a'); lic.href = p.license_url; lic.textContent = p.license; lic.rel = 'license noopener'; lic.target = '_blank';
      const src = document.createElement('a'); src.href = p.source; src.textContent = 'Wikimedia Commons'; src.rel = 'noopener'; src.target = '_blank';
      cr.append(`Фото: ${p.author}, `, lic, ' · ', src);
      cap.appendChild(cr);
      fig.append(img, cap); box.appendChild(fig);
    }
    box.hidden = !box.children.length;
  }
  function closeCard() {
    active = null; highlight(null);
    [pano, map].forEach((z) => { if (z) { z.extraBottom = 0; z.apply(true); } });
    $('card').hidden = true; $('list-wrap').hidden = false;
    setSheet('closed');
  }
  function highlight(n) {
    for (const v of ['pano', 'map']) marks[v].forEach((g, i) => g && g.classList.toggle('is-active', i === n));
  }
  function focusSight(n) {
    const s = D.sights[n - 1], pz = cur();
    const xy = view === 'pano' ? s.pano : s.map;
    // keep the marker above the bottom sheet on phones: the stage already ends above the
    // collapsed sheet, so only the part of the open card that reaches into the stage counts
    const cardH = isDesktop() ? 0 : parseFloat(getComputedStyle($('sheet')).getPropertyValue('--card-h')) || 260;
    const below = window.innerHeight - $('stage').getBoundingClientRect().bottom;
    const sheetH = Math.max(0, cardH - below);
    pz.extraBottom = sheetH;
    const s1 = Math.max(pz.s, view === 'pano' ? pz.minS * 1.25 : 0.45);
    pz.s = Math.min(pz.maxS, Math.max(pz.minS, s1));
    pz.tx = pz.vw / 2 - xy[0] * pz.s;
    pz.ty = (pz.vh - sheetH) / 2 - xy[1] * pz.s;
    pz.apply(true);
  }

  function buildHere() {
    if (!here) return;
    const p = D.panels[here];
    $('here').hidden = false;
    $('here').querySelector('.here__name').textContent = `Вы у ${p.name.replace('Стенд', 'стенда')}`;
    const body = $('here-body');
    for (const t of p.msg) { const e = document.createElement('p'); e.textContent = t; body.appendChild(e); }
    const head = $('here').querySelector('.here__head');
    const set = (open) => { head.setAttribute('aria-expanded', String(open)); body.hidden = !open; requestAnimationFrame(() => [pano, map].forEach((z) => z && z.apply(false))); };
    head.addEventListener('click', () => set(body.hidden));
    set(true);
    hereSet = set;
    // fold the message away once the visitor starts exploring the map
    $('stage').addEventListener('pointerdown', () => { if (!body.hidden) set(false); }, { once: true });
  }

  /* ---------------- GPS ---------------- */
  function toMap(lat, lon) {
    const g = D.map.geo;
    return [(lon - g.lon0) * g.klon - g.x0, g.y1 - (lat - g.lat0) * g.klat];
  }
  function toggleGps() {
    if (gpsWatch !== null) {
      navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null;
      $('btn-gps').classList.remove('is-on'); if (gpsG) gpsG.innerHTML = '';
      return;
    }
    if (!('geolocation' in navigator)) { toast('Геолокация недоступна на этом устройстве'); return; }
    if (view !== 'map') show('map');
    if (!map) { setTimeout(toggleGps, 700); return; }
    $('btn-gps').classList.add('is-on');
    toast('Определяем местоположение…', 2500);
    gpsFirst = true;
    gpsWatch = navigator.geolocation.watchPosition(onFix, (err) => {
      toast(err.code === 1 ? 'Нет доступа к геолокации. Разрешите его в настройках браузера.' : 'Не удалось определить местоположение. Попробуйте на открытом месте.', 6000);
      if (err.code === 1) toggleGps();
    }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  }
  function onFix(pos) {
    const { latitude: lat, longitude: lon, accuracy } = pos.coords;
    lastFix = pos.coords; updateSosCoords();
    const [x, y] = toMap(lat, lon);
    gpsG.innerHTML = '';
    svgEl('circle', { cx: x, cy: y, r: Math.max(accuracy, 5), class: 'gps-acc', 'data-sw': 1 }, gpsG);
    fixStrokes(gpsG);
    const dot = svgEl('g', {}, gpsG);
    svgEl('circle', { r: 8, class: 'gps-dot' }, dot);
    map.markers = map.markers.filter((m) => m.parentNode && m.parentNode !== gpsG);
    map.addMarker(dot, x, y); map.apply(false);
    const inside = x >= 0 && y >= 0 && x <= D.map.w && y <= D.map.h;
    if (gpsFirst) {
      gpsFirst = false;
      if (inside) { if (view !== 'map') show('map'); map.centerOn(x, y, Math.max(map.s, 0.6)); }
      else toast('Вы за пределами этой карты', 5000);
    }
  }

  /* ---------------- SOS ---------------- */
  function updateSosCoords() {
    if (!lastFix) return;
    const e = $('sos-coords');
    e.hidden = false;
    e.textContent = `Ваши координаты: ${lastFix.latitude.toFixed(5)}, ${lastFix.longitude.toFixed(5)} (±${Math.round(lastFix.accuracy)} м)`;
  }
  function openSos() {
    const d = $('sos');
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    if (!lastFix && 'geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition((p) => { lastFix = p.coords; updateSosCoords(); }, () => {}, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    }
  }
})();
