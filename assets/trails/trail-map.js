/* Interactive trail map (shared by all trails): 3D panorama + north-up map, sights, GPS, SOS. No dependencies.
   Per-trail content comes from <assets>/data.json; page config from window.TRAIL (see _layouts/trail-map.html). */
(() => {
  'use strict';
  const T = window.TRAIL || {};
  const A = T.assets || './';
  // data files are fetched with the site build in the URL: an offline cache left by an older version of the page
  // can then never hand this code data in an older format (it happened after the route update of 1 Dec)
  const V = T.build ? '?v=' + T.build : '';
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
      // fit the zoom to the current view first, so clamp() doesn't rescale after the centre is set
      this.s = Math.min(this.maxS, Math.max(this.minS, s || this.s));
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
      const dash = e.getAttribute('data-dash');   // "7 4": on-screen px
      if (dash) e.style.strokeDasharray = dash.split(' ').map((v) => `calc(var(--k, 1) * ${v}px)`).join(' ');
    });
  }

  // red trails: thin white edge under a red line (as on the print panels); style 'road': plain thin dashed line
  function drawTrails(svg, trails, key) {
    const g = svgEl('g', {}, svg);
    for (const k of Object.keys(trails || {})) {
      const r = trails[k]; if (!r) continue;
      const runs = []; let cur = [], vis = null;   // pano points carry a visibility flag
      for (const p of r[key]) {
        const v = p.length > 2 ? !!p[2] : true;
        if (vis === null || v === vis) cur.push(p); else { cur.push(p); runs.push([vis, cur]); cur = [p]; }
        vis = v;
      }
      if (cur.length) runs.push([vis, cur]);
      const w = r.thin ? 2.4 : 3.6;
      for (const [v, run] of runs) {
        if (run.length < 2) continue;
        const d = 'M' + run.map((p) => `${p[0]},${p[1]}`).join('L');
        if (r.style === 'road') { svgEl('path', { d, class: 'rd', 'data-sw': 1.8, 'data-dash': '7 4', opacity: v ? 0.85 : 0.45 }, g); continue; }
        if (r.style === 'paved') {
          svgEl('path', { d, class: 'pv-case', 'data-sw': 5 }, g);
          svgEl('path', { d, class: 'pv', 'data-sw': 3 }, g);
          continue;
        }
        if (r.style === 'lift') {   // cable car / chairlift: dark line with cross ticks, light edge (as on print)
          svgEl('path', { d, class: 'lf-case', 'data-sw': 4.5 }, g);
          svgEl('path', { d, class: 'lf', 'data-sw': 1.6 }, g);
          svgEl('path', { d, class: 'lf', 'data-sw': 7, 'data-dash': '1.4 9' }, g);
          continue;
        }
        if (r.style === 'area') {   // outline of an area (granite quarry): light dashed line
          svgEl('path', { d, class: 'ar', 'data-sw': 1.4, 'data-dash': '5 3' }, g);
          continue;
        }
        svgEl('path', { d, class: 'tr-case', 'data-sw': w + 2.6, opacity: v ? 0.95 : 0.5 }, g);
        svgEl('path', { d, class: 'tr', 'data-sw': w, opacity: v ? 1 : 0.5 }, g);
      }
    }
    fixStrokes(g);
    return g;
  }

  // yellow pointer runs: a row of pointer glyphs (shape of the trail signs), no line, each tip facing
  // the start of its run, i.e. the way back to the visitor centre. Glyphs keep a constant on-screen size
  // and spacing, so the row is re-laid when the zoom changes noticeably.
  function measure(pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const at = (d) => {
      d = Math.min(Math.max(d, 0), cum[cum.length - 1]);
      let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
      const a = pts[i - 1], b = pts[i], f = (d - cum[i - 1]) / Math.max(cum[i] - cum[i - 1], 1e-6);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a.length < 3 || (a[2] && b[2])];
    };
    return { len: cum[cum.length - 1], at };
  }
  function pointerShape(cx, cy, ang, L, H) {
    const t = 0.42 * H;   // arrow tip; the tail is straight, like the real trail signs
    const loc = [[L / 2, 0], [L / 2 - t, -H / 2], [-L / 2, -H / 2], [-L / 2, H / 2], [L / 2 - t, H / 2]];
    const c = Math.cos(ang), s = Math.sin(ang);
    return loc.map(([x, y]) => `${(cx + x * c - y * s).toFixed(1)},${(cy + x * s + y * c).toFixed(1)}`).join(' ');
  }
  function pointerLayer(svg, key) {
    const g = svgEl('g', { class: 'ptrs' }, svg);
    const runs = Object.values(D.pointers || {}).map((r) => measure(r[key]));
    let laid = 0;
    return (s) => {
      if (laid && Math.abs(Math.log2(s / laid)) < 0.2) return;
      laid = s;
      const k = 1 / s, gap = 30 * k, L = 18 * k, H = 8.5 * k, h = 3 * k;
      let out = '';
      for (const r of runs) {
        for (let d = gap * 0.5; d < r.len - gap * 0.3; d += gap) {
          const [x, y, vis] = r.at(d), [x0, y0] = r.at(d - h), [x1, y1] = r.at(d + h);
          out += `<polygon class="ptr${vis ? '' : ' ptr--hidden'}" points="${pointerShape(x, y, Math.atan2(y0 - y1, x0 - x1), L, H)}"/>`;
        }
      }
      g.innerHTML = out;
    };
  }

  function routeLabels(pz, svg, key) {
    for (const l of D.labels || []) {
      if (l.at_panel && l.at_panel === here) continue;   // the «Вы у стенда …» banner already names this place
      const p = l[key];
      const g = svgEl('g', { class: `rname rname--${l.cls}` }, svg);
      svgEl('text', { x: p.dx, y: p.dy, 'text-anchor': p.anchor, transform: `rotate(${p.rot} ${p.dx} ${p.dy})` }, g).textContent = l.text;
      pz.addMarker(g, p.x, p.y);
    }
  }
  // emergency vehicle access at the crossroads: icon sits left of the point, clear of the panel marker
  function ambulanceMarker(pz, svg, xy) {
    const g = svgEl('g', { class: 'mk-amb', role: 'img', 'aria-label': 'Место подъезда машин экстренной помощи' }, svg);
    const i = svgEl('g', { transform: 'translate(-50 -34)' }, g);   // above-left: clear of the panel and sight 2
    svgEl('path', { d: 'M0,3 q0,-3 3,-3 h17 l6,6 h2 q2,0 2,2 v7 h-30 z', class: 'amb-body' }, i);
    svgEl('rect', { x: 7, y: 4, width: 2.4, height: 7, class: 'amb-cross' }, i);
    svgEl('rect', { x: 4.7, y: 6.3, width: 7, height: 2.4, class: 'amb-cross' }, i);
    svgEl('circle', { cx: 7, cy: 13, r: 2.6, class: 'amb-wheel' }, i);
    svgEl('circle', { cx: 23, cy: 13, r: 2.6, class: 'amb-wheel' }, i);
    pz.addMarker(g, xy[0], xy[1]);
  }

  function sightMarker(pz, svg, s, xy, onClick) {
    const g = svgEl('g', { class: 'mk', 'data-n': s.n, role: 'button', 'aria-label': `${s.n}. ${s.name}` }, svg);
    // off: screen-px offset, for a sight standing at a panel so its number sits beside the panel marker
    const i = s.off ? svgEl('g', { transform: `translate(${s.off[0]} ${s.off[1]})` }, g) : g;
    svgEl('circle', { r: 22, class: 'hit' }, i);
    svgEl('circle', { r: 13, class: 'dot' }, i);
    svgEl('text', { y: 0.5 }, i).textContent = s.n;
    g.addEventListener('click', () => onClick(s.n));
    pz.addMarker(g, xy[0], xy[1]);
    return g;
  }
  function vcMarker(pz, svg, xy, lab = {}) {
    const g = svgEl('g', { class: 'mk-vc' }, svg);
    svgEl('circle', { r: 12 }, g); svgEl('text', { y: 0.5 }, g).textContent = 'В';
    const l = svgEl('text', { x: lab.dx ?? 18, y: lab.dy ?? 18, 'text-anchor': lab.anchor || 'start', class: 'mk-label' }, g); l.textContent = 'Визит-центр';
    pz.addMarker(g, xy[0], xy[1]);
  }
  // trail start without a visitor centre: tent (the rescue team's planned base) with a label
  function tentMarker(pz, svg, m, key) {
    const g = svgEl('g', { class: 'mk-tent' + (m.small ? ' mk-small' : ''), role: 'img', 'aria-label': m.label || 'Палатка' }, svg);
    const i = svgEl('g', { transform: `translate(${m.dx || 0} ${m.dy || 0})` }, g);   // screen-px offset from the point
    svgEl('path', { d: 'M-11,8 L0,-11 L11,8 Z', class: 'tent' }, i);
    svgEl('path', { d: 'M0,-11 L-3,8 M0,-11 L3,8', class: 'tent-door' }, i);
    if (m.label) svgEl('text', { x: 16, y: 5, class: 'mk-label' }, i).textContent = m.label;
    pz.addMarker(g, m[key][0], m[key][1]);
  }
  // pointer sign positions (client's GPX), flat map only
  function signMarkers(pz, svg, signs) {
    for (const p of signs || []) {
      const g = svgEl('g', { class: 'mk-sign' }, svg);
      svgEl('rect', { x: -3.5, y: -3.5, width: 7, height: 7, transform: 'rotate(45)' }, g);
      pz.addMarker(g, p[0], p[1]);
    }
  }
  // white tag with a pictogram, centred at (x, y) in marker space (screen px): same set as the print panels
  function tag(parent, kind, x, y) {
    const t = svgEl('g', { class: `tag tag--${kind}`, transform: `translate(${x} ${y})` }, parent);
    svgEl('rect', { x: -9, y: -9, width: 18, height: 18, rx: 3, class: 'tag__bg' }, t);
    if (kind === 'camera') {
      svgEl('rect', { x: -6, y: -3.4, width: 12, height: 8.2, rx: 1.3, class: 'tag__ink' }, t);
      svgEl('rect', { x: -2.5, y: -5.4, width: 5, height: 2.5, class: 'tag__ink' }, t);
      svgEl('circle', { cy: 0.8, r: 2.6, class: 'tag__bg0' }, t);
      svgEl('circle', { cy: 0.8, r: 1.3, class: 'tag__ink' }, t);
    } else if (kind === 'steps') {
      svgEl('path', { d: 'M-6.2,5.6 v-3.8 h4.1 v-3.8 h4.1 v-3.8 h4.1 v11.4 z', class: 'tag__ink' }, t);
    } else {
      svgEl('text', { y: 0.5, class: 'tag__txt' }, t).textContent = kind === 'wc' ? 'WC' : 'P';
    }
    return t;
  }
  // the first viewpoint: dot on the route, a short leader, then steps · camera · steps and its name (as on print)
  function viewpointMarker(pz, svg, m, key) {
    const g = svgEl('g', { class: 'mk-vp' + (m.small ? ' mk-small' : '') }, svg);
    // panorama: icons below-left, as on print; flat map: above-left, clear of the grotto (sight 1) just south of it
    const y = key === 'map' ? -20 : 20;
    svgEl('path', { d: `M0,0 L-20,${y > 0 ? 11 : -11}`, class: 'mk-vp__lead' }, g);
    svgEl('circle', { r: 4.5, class: 'mk-vp__dot' }, g);
    for (const [k, x] of [['steps', -50], ['camera', -30], ['steps', -10]]) tag(g, k, x, y);
    svgEl('text', { x: -64, y: y + 5, 'text-anchor': 'end', class: 'mk-label' }, g).textContent = m.label || '';
    pz.addMarker(g, m[key][0], m[key][1]);
  }
  function tagMarker(pz, svg, m, key, kind) {
    const g = svgEl('g', { class: `mk-tag mk-${kind}` + (m.small ? ' mk-small' : ''), role: 'img', 'aria-label': kind === 'wc' ? 'Туалеты' : 'Парковка' }, svg);
    tag(g, kind, m.dx || 0, m.dy || 0);
    pz.addMarker(g, m[key][0], m[key][1]);
  }
  function dotMarker(pz, svg, m, key) {
    const g = svgEl('g', { class: 'mk-dot' }, svg);
    svgEl('circle', { r: 5 }, g);
    if (m.label) svgEl('text', { x: -10, y: 22, 'text-anchor': 'end', class: 'mk-label' }, g).textContent = m.label;
    pz.addMarker(g, m[key][0], m[key][1]);
  }
  function extraMarkers(pz, svg, key) {
    if (D.ambulance) ambulanceMarker(pz, svg, D.ambulance[key]);
    if (D.visitor) vcMarker(pz, svg, D.visitor[key], D.visitor.label);
    for (const m of D.markers || []) {
      if (m.type === 'tent') tentMarker(pz, svg, m, key);
      else if (m.type === 'dot') dotMarker(pz, svg, m, key);
      else if (m.type === 'viewpoint') viewpointMarker(pz, svg, m, key);
      else if (m.type === 'wc' || m.type === 'parking') tagMarker(pz, svg, m, key, m.type === 'wc' ? 'wc' : 'parking');
    }
  }

  // p.off: the marker sits off the panel's point (screen px), joined by p.spurs short pointers that lead to it
  // (Саяногорск: «Вы здесь» below the Черёмуховый перевал crossroads, as on print)
  function panelMarker(pz, svg, n, xy, isHere, p = {}) {
    const root = svgEl('g', { class: isHere ? 'mk-here' : 'mk-panel' }, svg);
    let g = root;
    if (p.off) {
      // the pointers fill the gap between the panel's point and the marker (the pin's head sits ~48 px above its tip)
      const [ox, oy] = p.off, k = p.spurs || 2, ang = Math.atan2(oy, ox), len = Math.hypot(ox, oy);
      const gap = Math.max(0, len - (isHere ? 48 : 14)), ux = ox / len, uy = oy / len;
      for (let i = 1; i <= k; i++) {
        const d = gap * i / (k + 1);
        svgEl('polygon', { class: 'ptr-spur', points: pointerShape(ux * d, uy * d, ang, 16, 8) }, root);
      }
      g = svgEl('g', { transform: `translate(${ox} ${oy})` }, root);
    }
    if (isHere) {
      svgEl('path', { d: 'M0,0 l-12,-21 a14,14 0 1 1 24,0 z' }, g);
      svgEl('circle', { cx: 0, cy: -30, r: 5 }, g);
      const lx = p.label_left ? -104 : 18;   // the tag goes left of the pin when the panel says so (as on print)
      svgEl('rect', { x: lx, y: -50, width: 86, height: 24, rx: 4 }, g);
      svgEl('text', { x: lx + 43, y: -37.5 }, g).textContent = 'ВЫ ЗДЕСЬ';
    } else {
      svgEl('rect', { x: -7, y: -7, width: 14, height: 14, transform: 'rotate(45)' }, g);
      const t = svgEl('text', { x: 0, y: -16, 'text-anchor': 'middle' }, g); t.textContent = `Стенд ${n}`;
    }
    pz.addMarker(root, xy[0], xy[1]);
    return root;
  }


  // a panel can stand at a sight (Тогыз-Аз: Стенд 1 at the crossroads = sight 4, Стенд 2 at «950 м» = sight 6):
  // its marker then doubles as that sight. Page setting cross: {panel id: sight number} (a bare number means panel 1)
  const CROSS = typeof T.cross === 'number' ? (T.cross ? { 1: T.cross } : {}) : T.cross || {};
  const crossSights = new Set(Object.values(CROSS).map(Number));
  function addPanelsAndSights(pz, svg, key) {
    for (const s of D.sights) if (!crossSights.has(s.n)) marks[key][s.n] = sightMarker(pz, svg, s, s[key], openCard);
    for (const n of Object.keys(D.panels || {})) {
      const g = panelMarker(pz, svg, n, D.panels[n][key], n === here, D.panels[n]);
      const sn = Number(CROSS[n]);
      if (sn && D.sights[sn - 1]) {
        g.classList.add('mk'); g.setAttribute('role', 'button');
        g.setAttribute('aria-label', `${sn}. ${D.sights[sn - 1].name}`);
        g.addEventListener('click', () => openCard(sn));
        marks[key][sn] = g;
      }
    }
  }

  /* ---------------- app ---------------- */
  let hereSet = null;
  let D, pano, map, view = 'pano', active = null, gpsWatch = null, gpsG = null, gpsFirst = true, lastFix = null;
  let here = null;   // ?p=<panel id>: the visitor scanned that panel's QR
  const marks = { pano: [], map: [] };

  // photos are optional: a missing photos.json must not stop the map
  let PHOTOS = {};
  const photosReady = T.photos ? fetch(A + 'photos.json' + V).then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : Promise.resolve({});
  // the map starts from data.json alone; photos fill in when (and if) their list arrives
  photosReady.then((photos) => {
    PHOTOS = photos || {};
    if (D && active && PHOTOS[active]) { renderPhotos(active); sizeCard(); }
  });
  fetch(A + 'data.json' + V).then((r) => r.json())
    .then(init)
    .catch(() => toast('Не удалось загрузить данные карты. Проверьте связь.', 8000));

  function init(data) {
    D = data;
    const p = qs.get('p');   // own keys only: ?p=__proto__ and the like are ignored
    if (D.panels && p && Object.prototype.hasOwnProperty.call(D.panels, p)) here = p;
    buildSheet();
    buildHere();
    buildPano();
    // map is built lazily on first open, but prefetch the base map
    fetch(A + 'map.svg' + V).then((r) => r.text()).then((t) => { D._mapSvg = t; });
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
    // the map area can change size after the first layout (the web font arrives and the yellow message grows, the
    // banner folds): until the visitor first touches the map, keep the «Вы здесь» marker framed
    let touched = false;
    $('stage').addEventListener('pointerdown', () => { touched = true; }, { once: true });
    if (here && 'ResizeObserver' in window) {
      let last = '';
      new ResizeObserver(() => {
        const z = cur(), size = z ? `${z.vw}x${z.vh}` : '';
        if (!z || touched || size === last) return;
        last = size;
        revealHere(z, view);
      }).observe($('stage'));
    }
    const s = parseInt(qs.get('s'), 10);
    if (s >= 1 && s <= D.sights.length) openCard(s);
    if ('serviceWorker' in navigator && T.sw && location.protocol === 'https:') setupOffline();
  }

  // offline: one worker for all of /trails/ (it also catches the panels' QR addresses without the slash).
  // Older per-trail workers (scope /trails/<slug>/) would shadow it, so they are removed first.
  function setupOffline() {
    const sw = navigator.serviceWorker;
    const scope = new URL(T.scope, location.href).href;
    sw.getRegistrations()
      .then((regs) => Promise.all(regs.filter((r) => r.scope !== scope && r.scope.startsWith(new URL('/trails/', location.href).href))
        .map((r) => r.unregister())))
      .catch(() => {})
      .then(() => sw.register(T.sw, { scope: T.scope }))
      .then(() => sw.ready)
      .then((reg) => {
        // the files this trail needs offline; the worker saves them (missing optional ones are skipped)
        const urls = [T.page, $('trail-css') && $('trail-css').href, $('trail-js') && $('trail-js').src,
          document.querySelector('.bar__home img') && document.querySelector('.bar__home img').src,
          A + 'data.json' + V, A + 'map.svg' + V, A + D.pano.small, A + D.pano.src];
        if (T.photos) {
          urls.push(A + 'photos.json' + V);
          for (const list of Object.values(PHOTOS)) for (const p of list) urls.push(A + p.src);
        }
        if (reg.active) reg.active.postMessage({ type: 'cache', urls: urls.filter(Boolean) });
      })
      .catch(() => {});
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
    drawTrails(svg, D.trails, 'pano');
    const layPano = pointerLayer(svg, 'pano');
    // small icons (data: small) wait for a zoom where they sit clear of the numbers; phones held upright never go below it
    pano.opts.onChange = (s) => { layPano(s); svg.classList.toggle('hide-small', s < 0.45); };
    routeLabels(pano, svg, 'pano');
    extraMarkers(pano, svg, 'pano');
    addPanelsAndSights(pano, svg, 'pano');
    // initial view: fill height; centre on "you are here" or on the route
    pano.s = Math.max(pano.vw / w, pano.vh / h);
    const focus = here ? D.panels[here].pano : D.pano.focus || [w * 0.5, h * 0.45];
    pano.centerOn(focus[0], focus[1], null, false);
    if (here) revealHere(pano, 'pano');
  }

  // opened from a stand's QR (?p=): the «Вы здесь» marker (pin + tag, possibly set off its point) must start in view,
  // clear of the map-type tabs at the top and the locate/zoom buttons on the right. Near the panorama's edge the view
  // can't pan far enough, so it zooms in a step at a time until the marker fits.
  function revealHere(pz, key) {
    const p = D.panels[here], [x, y] = p[key], [ox, oy] = p.off || [0, 0];
    const box = { l: ox + (p.label_left ? -106 : -14), r: ox + (p.label_left ? 14 : 106), t: oy - 52, b: oy + 4 };
    const safe = { l: 12, r: pz.vw - 80, t: 64, b: pz.vh - 12 };
    for (let i = 0; i < 8; i++) {
      pz.tx = (safe.l + safe.r) / 2 - x * pz.s - (box.l + box.r) / 2;
      pz.ty = (safe.t + safe.b) / 2 - y * pz.s - (box.t + box.b) / 2;
      pz.apply(false);                                     // clamps to the content edges
      const sx = pz.tx + x * pz.s, sy = pz.ty + y * pz.s;
      if (sx + box.l >= safe.l && sx + box.r <= safe.r && sy + box.t >= safe.t && sy + box.b <= safe.b) return;
      if (pz.s >= pz.maxS) return;
      pz.s = Math.min(pz.maxS, pz.s * 1.2);
    }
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
    drawTrails(svg, D.trails, 'map');
    signMarkers(map, svg, D.signs);   // under the pointer glyphs
    // route names need room: on the flat map show them only once zoomed in past the whole-route view
    const layMap = pointerLayer(svg, 'map');
    map.opts.onChange = (s) => { layMap(s); svg.classList.toggle('is-far', s < 0.22); svg.classList.toggle('hide-small', s < 0.3); };
    routeLabels(map, svg, 'map');
    extraMarkers(map, svg, 'map');
    addPanelsAndSights(map, svg, 'map');
    gpsG = svgEl('g', {}, svg);
    // fit the marked route
    const xs = [], ys = [];
    for (const r of Object.values(D.pointers)) for (const p of r.map) { xs.push(p[0]); ys.push(p[1]); }
    map.fitBox(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 50);
    if (here) revealHere(map, 'map');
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
    const km = (m) => (m / 1000).toFixed(1).replace('.', ',');
    if ($('len')) $('len').textContent = D.stats || (D.lengths ? `Визит-центр → Перекрёсток троп ≈${km(D.lengths.approach)}\u00a0км → Поляна квадроциклистов ≈${km(D.lengths.geroev)}\u00a0км` : '');
    const n = D.sights.length, n10 = n % 10, n100 = n % 100;
    const word = n10 === 1 && n100 !== 11 ? 'объект' : n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14) ? 'объекта' : 'объектов';
    $('sheet-peek').textContent = D.sights_head ? `${D.sights_head} · ${n}` : `Что на маршруте · ${n} ${word}`;
    buildDistances();
    $('sheet-grip').addEventListener('click', () => setSheet($('sheet').classList.contains('is-open') || $('sheet').classList.contains('is-card') ? 'closed' : 'open'));
    $('card-close').addEventListener('click', closeCard);
    $('card-prev').addEventListener('click', () => openCard(active > 1 ? active - 1 : D.sights.length));
    $('card-next').addEventListener('click', () => openCard(active < D.sights.length ? active + 1 : 1));
    $('card-show').addEventListener('click', () => { focusSight(active); if (!isDesktop()) setSheet('card'); });
    // phone numbers kept in data.json override the page's fallback links (Тогыз-Аз)
    for (const [id, num, label] of [['call-admin', 'admin', 'admin_label'], ['call-pso', 'pso', 'pso_label']]) {
      if (!$(id) || !D.phones || !D.phones[num]) continue;
      $(id).href = 'tel:' + D.phones[num];
      $(id).querySelector('b').textContent = D.phones[label];
    }
  }
  // «Протяжённость»: route sections and trail lengths (print panels' block); a new group starts after a divider
  function buildDistances() {
    const box = $('dist'), ul = $('dist-list');
    if (!box || !D.distances || !D.distances.length) return;
    let group = null;
    for (const r of D.distances) {
      const li = document.createElement('li');
      li.className = 'dist__row' + (r.bold ? ' dist__row--total' : '') + (group !== null && r.group !== group ? ' dist__row--sep' : '');
      const lab = document.createElement('span'); lab.textContent = r.label;
      const val = document.createElement('b'); val.textContent = (r.m / 1000).toFixed(1).replace('.', ',') + '\u00a0км';
      li.append(lab, val); ul.appendChild(li);
      group = r.group;
    }
    box.hidden = false;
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
      img.addEventListener('load', () => {
        sizeCard();
        if (active === n && !isDesktop() && $('sheet').classList.contains('is-card')) focusSight(n);
      });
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

  // yellow banner: the panel's message when opened from its QR (?p=), or the trail's intro message
  function buildHere() {
    const p = here ? D.panels[here] : null;
    const title = p ? `Вы у ${p.name.replace('Стенд', 'стенда')}` : D.intro && D.intro.title;
    const msg = p ? p.msg : D.intro && D.intro.body;
    if (!title || !msg) return;
    $('here').hidden = false;
    $('here').classList.toggle('here--intro', !p);
    $('here').querySelector('.here__name').textContent = title;
    const body = $('here-body');
    for (const t of msg) { const e = document.createElement('p'); e.textContent = t; body.appendChild(e); }
    const head = $('here').querySelector('.here__head');
    // folding the banner changes the view's height (and the cover zoom): keep the same spot in the middle
    const centre = (z) => (z && z.vw ? [(z.vw / 2 - z.tx) / z.s, (z.vh / 2 - z.ty) / z.s] : null);
    const set = (open) => {
      const keep = [pano, map].map(centre);
      head.setAttribute('aria-expanded', String(open)); body.hidden = !open;
      requestAnimationFrame(() => [pano, map].forEach((z, i) => {
        if (!z) return;
        if (keep[i] && z.vw) z.centerOn(keep[i][0], keep[i][1], null, false); else z.apply(false);
      }));
    };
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
