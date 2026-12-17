// Hand-drawn annotations: marks, arrows and dimension lines that draw themselves on, the way an
// editor's pen would on a printed map.
//
// Every stroke is a filled outline built from a centreline and a pressure profile (thin where the
// pen lands and lifts, heavier mid-stroke), so the line has the weight changes of a real nib. The
// shape is fixed at creation from a seed (no jitter, nothing "boils" between frames). Drawing on
// cuts the centreline at the pen's position, which moves quickly at the start, slows into curves
// and settles at the end; the cut end is the round nib itself.
//
//   s.mark(target, { shape: 'circle' | 'underline' | 'cross' | 'highlight', … })
//   s.arrow(from, to, { label, curve, … })
//   s.measure(a, b, { unit, decimals, … })
import { Timed } from './layers.js';
import { prog, clamp, lerp, check, ease as getEase } from './ease.js';
import { h, isLngLat, PinEl, ScreenEl } from './overlay.js';
import { haversine, greatCircle, mercX, mercY, unmercX, unmercY, unwrap } from './geo.js';

const TAU = Math.PI * 2;
const f1 = (v) => (Math.round(v * 10) / 10).toString();
const SVGNS = 'http://www.w3.org/2000/svg';

/** Small seeded PRNG (mulberry32): the same seed always gives the same hand. */
function rng(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r, a, b) => a + (b - a) * r();
const sstep = (x) => { const p = clamp(x); return p * p * (3 - 2 * p); };

/**
 * Pressure along a stroke, s = 0..1 of its length → width factor. The pen lands a little thin, carries
 * its weight through the middle with a slow swell, and lifts off thinner and over a longer run.
 */
function pressure(r, { land = [0.3, 0.45], lift = [0.12, 0.25], swell = 0.1, inLen = [0.08, 0.14], outLen = [0.2, 0.3] } = {}) {
  const a = between(r, ...land), b = between(r, ...lift), e0 = between(r, ...inLen), e1 = between(r, ...outLen);
  const fq = between(r, 0.7, 1.3), ph = r() * TAU;
  return (s) => (a + (1 - a) * sstep(s / e0)) * (b + (1 - b) * sstep((1 - s) / e1)) * (1 + swell * Math.sin(TAU * s * fq + ph));
}

/** Pen speed over one stroke, v = 0..1 of its time → 0..1 of its "effort": quick start, long settle. */
const PEN = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : 1 - (1 - v) ** 2.3);
/** A ruled line: the hand gathers speed, then eases off into the end. */
const RULE = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : 0.5 - Math.cos(Math.PI * v) / 2);

/**
 * Outline of a stroke drawn up to `q` (0..1 of its effort). pts: centreline in px; W: full width in px;
 * prof: pressure profile. Effort = length + a cost per radian of turn, so the pen slows into curves.
 * Returns an SVG path string ('' when nothing is drawn yet).
 */
function strokeD(pts, W, prof, q, turnCost = 0.35, chisel = 0) {
  const n = pts.length;
  if (n < 2 || q <= 0) return '';
  const L = new Float64Array(n), T = new Float64Array(n), turn = new Float64Array(n);
  for (let i = 1; i < n; i++) L[i] = L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const Lt = L[n - 1];
  if (Lt < 0.5) return '';
  for (let i = 1; i < n - 1; i++) {
    const a = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]), b = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
    let d = Math.abs(b - a);
    if (d > Math.PI) d = TAU - d;
    turn[i] = d;
  }
  const K = (turnCost * Lt) / TAU;
  for (let i = 1; i < n; i++) T[i] = T[i - 1] + (L[i] - L[i - 1]) + K * (turn[i - 1] + turn[i]) * 0.5;
  const goal = clamp(q) * T[n - 1];
  let j = 0;
  while (j < n - 2 && T[j + 1] < goal) j++;
  const seg = T[j + 1] - T[j], f = q >= 1 ? 1 : seg > 0 ? clamp((goal - T[j]) / seg) : 1;
  const C = [lerp(pts[j][0], pts[j + 1][0], f), lerp(pts[j][1], pts[j + 1][1], f)];
  const Q = pts.slice(0, j + 1), S = Array.from(L.subarray(0, j + 1), (l) => l / Lt);
  if (f > 1e-4 || j === 0) { Q.push(C); S.push((L[j] + f * (L[j + 1] - L[j])) / Lt); }
  const m = Q.length;
  if (m < 2 || S[m - 1] * Lt < 0.6) return '';
  // tangents from the full stroke (stable at the moving head), normals to the left
  const tan = (k) => {
    const i = Math.min(k, j), a = Q[Math.max(0, k - 1)], b = k < m - 1 ? Q[k + 1] : pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    if (k === m - 1) { dx = pts[j + 1][0] - pts[j][0]; dy = pts[j + 1][1] - pts[j][1]; }
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  const Lf = [], Rt = [], R = [];
  for (let k = 0; k < m; k++) {
    const [tx, ty] = tan(k), r = Math.max(0.35, (W * prof(S[k])) / 2);
    const c = chisel * r; // a chisel nib held at an angle: the two edges are shifted along the stroke
    Lf.push(`${f1(Q[k][0] - ty * r + tx * c)} ${f1(Q[k][1] + tx * r + ty * c)}`);
    Rt.push(`${f1(Q[k][0] + ty * r - tx * c)} ${f1(Q[k][1] - tx * r - ty * c)}`);
    R.push(f1(r));
  }
  if (chisel) return `M${Lf.join('L')}L${Rt.reverse().join('L')}Z`;
  return `M${Lf.join('L')}A${R[m - 1]} ${R[m - 1]} 0 0 0 ${Rt[m - 1]}L${Rt.reverse().join('L')}A${R[0]} ${R[0]} 0 0 0 ${Lf[0]}Z`;
}

/** Quadratic Bézier sampled to n+1 points. */
function quad(a, c, b, n) {
  const out = [];
  for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); }
  return out;
}

/** Part of a polyline between arc lengths d0 and d1 (px). */
function trim(pts, d0, d1) {
  const out = [];
  let acc = 0;
  const at = (i, d) => { const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) || 1, k = (d - acc) / l; return [lerp(pts[i][0], pts[i + 1][0], k), lerp(pts[i][1], pts[i + 1][1], k)]; };
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (acc + l >= d0 && acc <= d1) {
      if (!out.length) out.push(acc >= d0 ? pts[i] : at(i, d0));
      if (acc + l <= d1) out.push(pts[i + 1]); else { out.push(at(i, d1)); break; }
    }
    acc += l;
  }
  return out;
}
const lengthOf = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };

// ---- shapes (local coordinates; for a loop round a geometry they are map units, else px) ----------

/**
 * A loop drawn freehand round an ellipse (half-axes a, b): tilted a little, flatter on one side, drawn
 * anticlockwise from the upper left, and running on past its start by 9–15 % of the turn, slightly
 * outside it (a spiral, so the closing pass reads as a second line rather than a retrace).
 */
function loopShape(r, a, b, rot = 0) {
  const tilt = between(r, -0.16, 0.12), start = -Math.PI / 2 - between(r, 0.35, 0.95) - rot; // rot: the frame's angle to the screen
  const sweep = TAU * between(r, 1.09, 1.15), drift = between(r, 0.075, 0.11);
  const p1 = r() * TAU, p2 = r() * TAU, flat = between(r, 0.05, 0.1), n = 120, out = [];
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  for (let i = 0; i <= n; i++) {
    const f = i / n, th = start - sweep * f;
    const k = 1 + 0.045 * Math.sin(2 * th + p1) + 0.03 * Math.cos(th + p2) + drift * (f - 0.45);
    let x = a * k * Math.cos(th), y = b * k * Math.sin(th);
    if (y > 0) y *= 1 - flat; // the lower side is pressed a little flatter
    out.push([x * ct - y * st, x * st + y * ct]);
  }
  return [out, tilt];
}

/** Underline: a quick stroke under [x0, x1] at y, rising slightly to the right, ending in a small lift. */
function underlineShape(r, x0, x1, y, u) {
  const len = x1 - x0, a = x0 - len * between(r, 0.02, 0.06), b = x1 + len * between(r, 0.04, 0.09);
  const rise = (b - a) * between(r, 0.018, 0.04), bow = between(r, 1, 3) * u, hook = between(r, 2, 4) * u, n = 44, out = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    out.push([lerp(a, b, f), y + bow * 4 * f * (1 - f) - rise * f - hook * sstep((f - 0.88) / 0.12) ** 1.5]);
  }
  return [out];
}

/** X marks the spot: two strokes, the second a little shorter and steeper, both slightly bowed. */
function crossShape(r, s) {
  const stroke = (ax, ay, bx, by, bend) => {
    const c = [(ax + bx) / 2 + (by - ay) * bend, (ay + by) / 2 - (bx - ax) * bend];
    return quad([ax, ay], c, [bx, by], 16);
  };
  const k = between(r, 0.82, 0.95);
  return [
    stroke(-s * between(r, 0.9, 1.05), -s * between(r, 0.85, 1), s * between(r, 0.95, 1.1), s * between(r, 0.9, 1.05), between(r, 0.03, 0.07)),
    stroke(s * k * between(r, 0.85, 1), -s * between(r, 1, 1.12), -s * k * between(r, 0.9, 1.05), s * k * between(r, 0.95, 1.05), -between(r, 0.02, 0.06)),
  ];
}

/** Highlighter swipe through the middle of a label: a broad, nearly straight pass with soft ends. */
function swipeShape(r, x0, x1, y, hh) { // y: where the swipe runs (a little below the middle of the words)
  const pad = hh * between(r, 0.15, 0.3), a = x0 - pad, b = x1 + pad * between(r, 0.8, 1.3);
  const rise = between(r, 0.006, 0.02) * (b - a), n = 24, out = [];
  for (let i = 0; i <= n; i++) { const f = i / n; out.push([lerp(a, b, f), y - rise * f + hh * 0.04 * Math.sin(Math.PI * f)]); }
  return [out];
}

// ---- shared machinery ----------------------------------------------------------------------------

const MARK_SHAPES = ['circle', 'underline', 'cross', 'highlight'];

class SketchEl extends Timed {
  constructor(scene, o, defaults) {
    super(scene, o, defaults);
    if (o.outDur === undefined) this.outDur = 0.5;
    this.seed = o.seed ?? (scene._sketchN = (scene._sketchN || 0) + 1);
    this.u = 1;
  }
  _root(cls) {
    const ov = this.scene.overlay;
    this.u = ov.u;
    const el = (this.el = h('div', 'k-sk ' + cls, ov.geo));
    el.style.setProperty('--c', this.o.color);
    const svg = (this.svg = document.createElementNS(SVGNS, 'svg'));
    svg.setAttribute('width', '1');
    svg.setAttribute('height', '1');
    svg.setAttribute('overflow', 'visible');
    el.appendChild(svg);
    this.path = document.createElementNS(SVGNS, 'path');
    svg.appendChild(this.path);
    this._d = null;
    return el;
  }
  _setD(d) { if (d !== this._d) { this.path.setAttribute('d', d); this._d = d; } }
  _setT(x, y) { const tr = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`; if (tr !== this._tr) { this.el.style.transform = tr; this._tr = tr; } }
  _on(t, last = this.at + this.dur) { return t >= this.at && (this.end === null || t < this.end + this.outDur) && last >= 0; }
  _hide() { if (this._shown !== false) { this.el.style.display = 'none'; this._shown = false; } }
  _show(op) {
    if (this._shown !== true) { this.el.style.display = ''; this._shown = true; }
    const v = op.toFixed(3);
    if (v !== this._op) { this.el.style.opacity = v; this._op = v; }
  }
  _out(t) { return this.end === null ? 0 : getEase('inOutCubic')(prog(t, this.end, this.outDur)); }
  /** Draw a list of strokes [{ pts, w, prof, t0, t1, pen }] at element progress P (0..1 of dur). */
  _strokes(list, P) {
    let d = '';
    for (const s of list) {
      const v = s.t1 > s.t0 ? clamp((P - s.t0) / (s.t1 - s.t0)) : P >= s.t0 ? 1 : 0;
      if (v > 0) d += strokeD(s.pts, s.w, s.prof, (s.pen || PEN)(v), s.turn ?? 0.35, s.chisel || 0);
    }
    return d;
  }
}

/** Where an element's words are, in stage px relative to its anchor (measured once, after layout). */
function measure(scene, node, anchorNode) {
  const root = scene.overlay.root.getBoundingClientRect(), k = scene.width / (root.width || scene.width);
  const r = node.getBoundingClientRect(), o = anchorNode ? anchorNode.getBoundingClientRect() : { left: root.left, top: root.top };
  return [(r.left - o.left) * k, (r.top - o.top) * k, (r.right - o.left) * k, (r.bottom - o.top) * k];
}
/** Temporarily show an element (and its ancestors' display) so it can be measured. */
function withShown(els, fn) {
  const saved = els.map((e) => e && [e, e.style.display]);
  for (const s of saved) if (s) s[0].style.display = '';
  try { return fn(); } finally { for (const s of saved) if (s) s[0].style.display = s[1]; }
}

/** Every coordinate of a geometry-like value (Feature, FeatureCollection, geometry, s.place() result, coords, line). */
function coordsOf(g, out = []) {
  if (!g) return out;
  if (Array.isArray(g)) { if (typeof g[0] === 'number') out.push(g); else for (const x of g) coordsOf(x, out); return out; }
  if (g.coords && g.metric) return coordsOf(g.coords, out);
  if (g.geojson) return coordsOf(g.geojson, out);
  if (g.type === 'FeatureCollection') { for (const f of g.features) coordsOf(f, out); return out; }
  if (g.type === 'Feature') return coordsOf(g.geometry, out);
  if (g.type === 'GeometryCollection') { for (const x of g.geometries) coordsOf(x, out); return out; }
  if (g.coordinates) return coordsOf(g.coordinates, out);
  return out;
}

/** The ellipse (map units) that a hand would draw round a set of points: principal axes, all points inside. */
function fitEllipse(lnglats) {
  const ref = lnglats[0][0];
  const P = unwrap([[ref, 0], ...lnglats.map((c) => [c[0], c[1]])]).slice(1).map((c) => [mercX(c[0]), mercY(c[1])]);
  const step = Math.max(1, Math.floor(P.length / 4000));
  let mx = 0, my = 0, n = 0;
  for (let i = 0; i < P.length; i += step) { mx += P[i][0]; my += P[i][1]; n++; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < P.length; i += step) { const dx = P[i][0] - mx, dy = P[i][1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const phi = 0.5 * Math.atan2(2 * sxy, sxx - syy), c = Math.cos(phi), s = Math.sin(phi);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, y] of P) { const u = (x - mx) * c + (y - my) * s, v = -(x - mx) * s + (y - my) * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  let eu = Math.max((u1 - u0) / 2, 1e-9), ev = Math.max((v1 - v0) / 2, 1e-9);
  ev = Math.max(ev, eu * 0.3); eu = Math.max(eu, ev * 0.3); // no needle-thin loops
  let k = 1;
  for (const [x, y] of P) { const u = (x - mx) * c + (y - my) * s - cu, v = -(x - mx) * s + (y - my) * c - cv; k = Math.max(k, Math.hypot(u / eu, v / ev)); }
  return { cx: mx + cu * c - cv * s, cy: my + cu * s + cv * c, phi, a: eu * k, b: ev * k };
}

const targetLngLat = (x) => (isLngLat(x) ? [x[0], x[1]] : x && isLngLat(x.lnglat) ? x.lnglat : null);
const altOf = (x) => (x && x.o && x.o.alt) || 0;

/**
 * A hand-drawn mark: s.mark(target, { shape, at, dur, end, color, width, pad, size, seed })
 *   target: [lng, lat] (constant screen size) · a geometry / s.place() result (the loop fits it, in map space)
 *           · a pin / label / text element (the mark fits its words)
 *   shape:  circle · underline · cross · highlight
 */
export class MarkEl extends SketchEl {
  constructor(scene, target, o = {}) {
    check(o, ['shape', 'color', 'width', 'pad', 'size', 'seed'], 's.mark()');
    const shape = o.shape || 'circle';
    if (!MARK_SHAPES.includes(shape)) throw new Error(`s.mark(): unknown shape "${shape}". Valid: ${MARK_SHAPES.join(', ')}`);
    super(scene, o, { dur: { circle: 0.8, underline: 0.5, cross: 0.6, highlight: 0.5 }[shape] });
    this.o = { color: scene.theme.accent, ...o, shape };
    this.shape = shape;
    if (isLngLat(target)) this.kind = 'point';
    else if (target instanceof PinEl) this.kind = 'pin';
    else if (target instanceof ScreenEl) this.kind = 'screen';
    else if (target && typeof target === 'object' && !(target instanceof Timed)) this.kind = 'geo';
    else throw new Error('s.mark(target): target must be [lng, lat], a geometry / s.place() result, or a pin / label / text element');
    if ((shape === 'underline' || shape === 'highlight') && (this.kind === 'point' || this.kind === 'geo'))
      throw new Error(`s.mark(): shape "${shape}" goes under / behind words — pass a pin, label or text element (for a place, use shape: 'circle' or 'cross')`);
    if (this.kind === 'screen' && shape === 'cross') throw new Error('s.mark(): a cross marks a place — pass [lng, lat] or a pin');
    this.target = target;
    if (this.kind === 'point') this.lnglat = [target[0], target[1]];
    else if (this.kind === 'pin') this.lnglat = target.lnglat;
    else if (this.kind === 'geo') {
      const cs = coordsOf(target);
      if (!cs.length) throw new Error('s.mark(target): no coordinates found in the geometry');
      this.fit = fitEllipse(cs);
      this.lnglat = [unmercX(this.fit.cx), unmercY(this.fit.cy)];
    }
  }
  /**
   * Where an arrow coming from direction (dx, dy) should stop: { x, y } offset of the point it aims at
   * (px from the anchor) and r, the distance from there to the mark's edge on that side. null: aim at the anchor.
   */
  edge(dx, dy) {
    this._ensure();
    if (this.kind === 'geo' || this.kind === 'screen') return null;
    if (this.shape === 'cross') return { x: 0, y: 0, r: (this.o.size ?? 15) * this.u * 1.2 };
    if (!this.ell) return null;
    const { cx, cy, a, b, tilt } = this.ell, ph = Math.atan2(dy, dx) - tilt;
    return { x: cx, y: cy, r: ((a * b) / Math.hypot(b * Math.cos(ph), a * Math.sin(ph))) * 1.06 };
  }
  /** Build the strokes on first use (a pin's label box needs layout and fonts). */
  _ensure() {
    if (this.strokes) return;
    if (this.kind === 'screen') this._build(this._box());
    else this._build(this.kind === 'pin' && this.shape !== 'cross' ? this._box() : { x0: 0, y0: 0, x1: 0, y1: 0 });
  }
  mount() {
    // a highlighter goes over the words and blends with them (screen on dark maps, multiply on light), so
    // the words keep their colour and the label's halo can't hide the ink
    this._root('k-mark k-' + this.shape + (this.shape === 'highlight' ? (this.scene.theme.dark ? ' k-screen' : ' k-multiply') : ''));
    this.r = rng(this.seed * 31 + MARK_SHAPES.indexOf(this.shape));
    if (this.kind === 'geo' && this.shape === 'cross') this.kind = 'point'; // an X keeps its size, at the shape's centre
    if (this.kind === 'point') this._build({ x0: 0, y0: 0, x1: 0, y1: 0 });
    if (this.kind === 'geo') {
      const { cx, cy, phi, a, b } = this.fit, pad = this.o.pad ?? 1.14, c = Math.cos(phi), s = Math.sin(phi);
      this._build(null, a * pad, b * pad, phi);
      // fixed in map space: the loop scales and tilts with the camera
      this.ll = this.strokes.map((st) => st.pts.map(([x, y]) => [unmercX(cx + x * c - y * s), unmercY(cy + x * s + y * c)]));
    }
  }
  /** Build the strokes for a box (px, relative to the anchor), or for a map-space ellipse a × b. */
  _build(box, A, B, rot = 0) {
    const o = this.o, u = this.u, r = this.r, sh = this.shape;
    const W = (o.width ?? { circle: 4, underline: 3.6, cross: 4.4, highlight: 0 }[sh]) * u;
    const strokes = [];
    if (sh === 'circle') {
      let a = A, b = B, cx = 0, cy = 0;
      if (box) {
        cx = (box.x0 + box.x1) / 2; cy = (box.y0 + box.y1) / 2;
        const pad = (o.pad ?? 8) * u;
        if (box.x1 - box.x0 < 1) { a = (o.size ?? 40) * u * 1.08; b = (o.size ?? 40) * u * 0.92; } // a point: a loop of fixed size
        else {
          // the flattest ellipse that still clears the corners of the words' box
          const hw = (box.x1 - box.x0) / 2, hh = (box.y1 - box.y0) / 2;
          b = hh * 1.55 + pad; a = hw / Math.sqrt(1 - (hh / (b - pad * 0.3)) ** 2) + pad;
        }
      }
      const [pts, tilt] = loopShape(r, a, b, rot);
      this.ell = { cx, cy, a, b, tilt };
      strokes.push({ pts: pts.map(([x, y]) => [x + cx, y + cy]), w: W, prof: pressure(r), t0: 0, t1: 1, turn: 0.3 });
    } else if (sh === 'cross') {
      const [s1, s2] = crossShape(r, (o.size ?? 15) * u);
      const prof = { inLen: [0.04, 0.08], outLen: [0.2, 0.3], land: [0.6, 0.75], lift: [0.3, 0.45], swell: 0.06 };
      strokes.push({ pts: s1, w: W, prof: pressure(r, prof), t0: 0, t1: 0.42 });
      strokes.push({ pts: s2, w: W * 0.95, prof: pressure(r, prof), t0: 0.58, t1: 1 });
    } else if (sh === 'underline') {
      const [pts] = underlineShape(r, box.x0, box.x1, box.y1 + (o.pad ?? 5) * u, u);
      strokes.push({ pts, w: W, prof: pressure(r, { land: [0.4, 0.55], inLen: [0.04, 0.08], outLen: [0.25, 0.4] }), t0: 0, t1: 1, turn: 1.2 });
    } else {
      const hh = box.y1 - box.y0, [pts] = swipeShape(r, box.x0, box.x1, box.y0 + hh * 0.56, hh);
      strokes.push({ pts, w: o.width ? o.width * u : hh * 0.6, prof: pressure(r, { land: [0.8, 0.9], lift: [0.75, 0.85], inLen: [0.01, 0.03], outLen: [0.02, 0.05], swell: 0.05 }), t0: 0, t1: 1, pen: (v) => PEN(v) * 0.15 + RULE(v) * 0.85, chisel: 0.55 });
    }
    this.strokes = strokes;
  }
  /** Label / text box of the target, relative to its anchor (measured once, once layout and fonts are done). */
  _box() {
    const tg = this.target, sh = this.shape;
    if (this.kind === 'pin') {
      const words = sh === 'circle' ? tg.inner : tg.nameEl;
      if (!words) return { x0: 0, y0: 0, x1: 0, y1: 0 };
      const b = withShown([tg.el], () => measure(this.scene, words, tg.el));
      if (sh === 'circle' && tg.dot) { const r = (tg.o.size * this.u) / 2; b[0] = Math.min(b[0], -r); b[1] = Math.min(b[1], -r); b[2] = Math.max(b[2], r); b[3] = Math.max(b[3], r); }
      return { x0: b[0], y0: b[1], x1: b[2], y1: b[3] };
    }
    const main = tg.el.querySelector('.b-main') || tg.el;
    const b = withShown([tg.el], () => measure(this.scene, main, null));
    return { x0: b[0], y0: b[1], x1: b[2], y1: b[3] };
  }
  update(t) {
    if (!this._on(t)) { this._hide(); return; }
    const s = this.scene;
    let x = 0, y = 0, fade = 1;
    if (this.kind !== 'screen') {
      const p = s.project(this.lnglat, altOf(this.target));
      // a loop round an area stays while any of it can be on screen; on the globe it goes with its centre
      if (!p.visible && (this.kind !== 'geo' || s.cfg.globe)) { this._hide(); return; }
      fade = p.fade; x = p.x; y = p.y;
    }
    this._ensure();
    const P = prog(t, this.at, this.dur);
    let list = this.strokes;
    if (this.kind === 'geo') { list = this.strokes.map((st, i) => ({ ...st, pts: this.ll[i].map((c) => { const q = s.project(c); return [q.x, q.y]; }) })); x = y = 0; }
    const key = this.kind === 'geo' ? null : P;
    if (key === null || key !== this._P) { this._setD(this._strokes(list, P)); this._P = key; }
    this._setT(x, y);
    this._show(fade * (1 - this._out(t)));
  }
}

/**
 * A hand-drawn arrow: s.arrow(from, to, { label, curve, head, gap, at, dur, end, color, width, seed })
 *   to:   [lng, lat] | an element with a place (pin, ping, mark): the arrow stops just short of it
 *   from: [lng, lat] | { offset: [dx, dy] } px from the target (an annotation coming in from empty space)
 *   label: a short note at the tail; it is written first and the arrow leaves it
 */
export class ArrowEl extends SketchEl {
  constructor(scene, from, to, o = {}) {
    check(o, ['label', 'curve', 'head', 'gap', 'color', 'width', 'seed'], 's.arrow()');
    super(scene, o, { dur: 0.8 });
    this.o = { color: scene.theme.accent, ...o };
    this.toEl = !isLngLat(to) && to && typeof to === 'object' ? to : null;
    this.lnglat = targetLngLat(to);
    if (!this.lnglat) throw new Error('s.arrow(from, to): `to` must be [lng, lat] or an element with a place (pin, label, ping, mark)');
    if (isLngLat(from)) this.fromLL = [from[0], from[1]];
    else if (from && Array.isArray(from.offset) && from.offset.length === 2) this.offset = from.offset;
    else { const ll = targetLngLat(from); if (ll) this.fromLL = ll; else throw new Error('s.arrow(from, to): `from` must be [lng, lat], an element, or { offset: [dx, dy] } (px from the target)'); }
    this.text = o.label ?? undefined;
    // the note is written first; the pen leaves it for the arrow a little before the last word lands
    this.write = this.text ? clamp(0.3 + String(this.text).length * 0.022, 0.5, 1.2) : 0;
    this.lead = this.text ? this.write * 0.6 : 0;
  }
  /** Time the stroke starts (after the note has begun) and the whole entrance. */
  drawSpan() { return { at: this.at + this.lead, dur: this.dur }; }
  mount() {
    this._root('k-arrow');
    const u = this.u, o = this.o, r = rng(this.seed * 17 + 5);
    this.r = {
      bend: o.curve ?? between(r, 0.13, 0.2) * (r() < 0.5 ? -1 : 1), shift: between(r, -0.08, 0.08),
      a1: between(r, 0.42, 0.5), a2: between(r, 0.46, 0.56), l1: between(r, 0.9, 1.04), l2: between(r, 0.8, 0.95),
      m1: between(r, -0.6, 0.6) * u, m2: between(r, 0.6, 1.4) * u, c1: between(r, -0.05, 0.08), c2: between(r, -0.08, 0.05),
      prof: pressure(r, { lift: [0.3, 0.45], outLen: [0.12, 0.2] }), hp1: pressure(r, { land: [0.55, 0.7], lift: [0.1, 0.2], inLen: [0.05, 0.1], outLen: [0.35, 0.5] }), hp2: pressure(r, { land: [0.55, 0.7], lift: [0.1, 0.2], inLen: [0.05, 0.1], outLen: [0.35, 0.5] }),
    };
    if (this.text) {
      this.note = h('div', 'k-note', this.el);
      this.lines = String(this.text).split('\n').map((ln) => h('div', 'k-ln', this.note, ln));
    }
  }
  _gap() {
    const o = this.o, u = this.u, tg = this.toEl;
    if (o.gap != null) return o.gap * u;
    if (tg instanceof PinEl) return ((tg.o.kind === 'none' ? 0 : tg.o.size / 2) + 9) * u;
    return 10 * u;
  }
  /** Shaft and head in stage px for the current camera. */
  _geom(tip, tail, gap1 = null) {
    const o = this.o, u = this.u, R = this.r;
    const dx = tip[0] - tail[0], dy = tip[1] - tail[1], L = Math.hypot(dx, dy) || 1;
    // a bow to one side, its deepest point a little off the middle
    const c = [tail[0] + dx * (0.5 + R.shift) - (dy / L) * R.bend * L, tail[1] + dy * (0.5 + R.shift) + (dx / L) * R.bend * L];
    const full = quad(tail, c, tip, 40), len = lengthOf(full);
    const g0 = this.note ? 9 * u : 0, g1 = gap1 ?? this._gap();
    const shaft = trim(full, g0, Math.max(g0 + 1, len - g1));
    const E = shaft[shaft.length - 1], Pm = shaft[Math.max(0, shaft.length - 3)];
    let tx = E[0] - Pm[0], ty = E[1] - Pm[1];
    const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    const W = (o.width ?? 3.2) * u, H = o.head === false ? 0 : (o.head ?? 9 + W / u * 2.6) * u;
    const head = [];
    if (H > 0) {
      // two quick strokes from the barbs into the point; they don't quite close on the shaft
      const barb = (ang, l, m, bend, side) => {
        const ca = Math.cos(ang * side), sa = Math.sin(ang * side);
        const bx = -(tx * ca - ty * sa), by = -(tx * sa + ty * ca);
        const B = [E[0] + bx * H * l, E[1] + by * H * l], A = [E[0] + tx * 1.5 * u - ty * m, E[1] + ty * 1.5 * u + tx * m];
        const mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2, ex = A[0] - B[0], ey = A[1] - B[1];
        return quad(B, [mx - ey * bend, my + ex * bend], A, 8);
      };
      head.push(barb(R.a1, R.l1, R.m1, R.c1, 1), barb(R.a2, R.l2, R.m2, R.c2, -1));
    }
    // the tail's outward direction, for placing the note
    const s0 = shaft[0], s1 = shaft[Math.min(3, shaft.length - 1)];
    let vx = s0[0] - s1[0], vy = s0[1] - s1[1];
    const vl = Math.hypot(vx, vy) || 1;
    return { shaft, head, W, tail: [tail[0], tail[1]], v: [vx / vl, vy / vl] };
  }
  update(t) {
    if (!this._on(t)) { this._hide(); return; }
    const s = this.scene, u = this.u, tp = s.project(this.lnglat, altOf(this.toEl));
    let tail, fade = tp.fade, vis = tp.visible;
    if (this.offset) tail = [tp.x + this.offset[0] * u, tp.y + this.offset[1] * u];
    else { const q = s.project(this.fromLL); tail = [q.x, q.y]; vis = vis && q.visible; fade = Math.min(fade, q.fade); }
    if (!vis) { this._hide(); return; }
    // aimed at a mark: stop short of its loop on the side the arrow comes from
    let tip = [tp.x, tp.y], gap = null;
    const e = this.toEl instanceof MarkEl ? this.toEl.edge(tail[0] - tp.x, tail[1] - tp.y) : null;
    if (e) { tip = [tp.x + e.x, tp.y + e.y]; gap = this.toEl.edge(tail[0] - tip[0], tail[1] - tip[1]).r + (this.o.gap ?? 8) * u; }
    const G = this._geom(tip, tail, gap), R = this.r;
    const t0 = this.at + this.lead, P = prog(t, t0, this.dur);
    this._setD(this._strokes([
      { pts: G.shaft, w: G.W, prof: R.prof, t0: 0, t1: 0.7, turn: 0.6 },
      { pts: G.head[0] || [], w: G.W * 0.92, prof: R.hp1, t0: 0.76, t1: 0.88 },
      { pts: G.head[1] || [], w: G.W * 0.88, prof: R.hp2, t0: 0.89, t1: 1 },
    ], P));
    this._setT(0, 0);
    if (this.note) this._note(t, G);
    this._show(fade * (1 - this._out(t)));
  }
  /** The note sits beyond the tail, on the side the arrow leaves from, and is written on line by line. */
  _note(t, G) {
    const [vx, vy] = G.v, m = Math.max(Math.abs(vx), Math.abs(vy)) || 1, ux = vx / m, uy = vy / m, gap = 4 * this.u;
    const x = G.tail[0] + vx * gap, y = G.tail[1] + vy * gap;
    const tr = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(${(-50 + 50 * ux).toFixed(1)}%, ${(-50 + 50 * uy).toFixed(1)}%)`;
    if (tr !== this._ntr) { this.note.style.transform = tr; this._ntr = tr; }
    const al = ux > 0.35 ? 'left' : ux < -0.35 ? 'right' : 'center';
    if (al !== this._nal) { this.note.style.textAlign = al; this._nal = al; }
    const n = this.lines.length, per = this.write / (n - (n - 1) * 0.25);
    this.lines.forEach((ln, i) => writeOn(ln, prog(t, this.at + i * per * 0.75, per)));
  }
}

/** Handwriting reveal of one line: a soft-edged wipe left to right, with the ink settling. */
function writeOn(el, p) {
  const k = p >= 1 ? '' : p <= 0 ? 'none' : String(p.toFixed(3));
  if (el._k === k) return;
  el._k = k;
  if (k === 'none') { el.style.opacity = 0; return; }
  el.style.opacity = '';
  if (!k) { el.style.maskImage = el.style.webkitMaskImage = ''; return; }
  const e = 1 - (1 - p) ** 1.6, x = -12 + e * 124; // the edge runs from before the first letter to past the last
  const m = `linear-gradient(90deg, #000 ${x.toFixed(2)}%, transparent ${(x + 12).toFixed(2)}%)`;
  el.style.maskImage = el.style.webkitMaskImage = m;
}

/**
 * A dimension line between two places with the true distance written at its middle:
 * s.measure(a, b, { label, unit: 'km' | 'mi', decimals, offset, gap, ticks, at, dur, end, color, width, seed })
 */
export class MeasureEl extends SketchEl {
  constructor(scene, a, b, o = {}) {
    check(o, ['label', 'unit', 'decimals', 'offset', 'gap', 'ticks', 'color', 'width', 'seed'], 's.measure()');
    super(scene, o, { dur: 1.3 });
    this.o = { color: scene.theme.accent, unit: 'km', ticks: 'auto', ...o };
    if (!['km', 'mi'].includes(this.o.unit)) throw new Error(`s.measure(): unknown unit "${this.o.unit}". Valid: km, mi`);
    this.a = targetLngLat(a); this.b = targetLngLat(b);
    // a pin at an end: the line stops just outside its dot, so the end ticks stay visible
    this.gaps = [a, b].map((x) => (x instanceof PinEl && x.o.kind !== 'none' ? x.o.size / 2 + 6 : 0));
    // a pin's dot already marks its end; a bare place gets a tick
    this.ticks = [a, b].map((x, i) => (this.o.ticks === 'auto' ? !this.gaps[i] : !!this.o.ticks));
    if (!this.a || !this.b) throw new Error('s.measure(a, b): a and b must be [lng, lat] or elements with a place (pin, label)');
    /** the true (great-circle) distance in km */
    this.km = haversine(this.a, this.b);
    this.gc = greatCircle(this.a, this.b, 64);
    this.lnglat = this.gc[32];
    const v = this.o.unit === 'mi' ? this.km / 1.609344 : this.km, dec = this.o.decimals ?? (v >= 100 ? 0 : 1);
    this.value = v;
    this.text = this.o.label === false ? undefined : this.o.label ?? `${new Intl.NumberFormat(scene.cfg.locale, { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v)} ${this.o.unit}`;
  }
  mount() {
    this._root('k-measure');
    const r = rng(this.seed * 13 + 3);
    this.r = {
      bow: between(r, -0.006, 0.006), t1: between(r, -0.14, 0.14), t2: between(r, -0.14, 0.14), l1: between(r, 0.85, 1.05), l2: between(r, 0.85, 1.05),
      prof: pressure(r, { land: [0.35, 0.5], lift: [0.3, 0.42], inLen: [0.04, 0.07], outLen: [0.06, 0.12], swell: 0.1 }),
      tp1: pressure(r, { land: [0.5, 0.6], lift: [0.2, 0.3], inLen: [0.1, 0.2], outLen: [0.3, 0.4] }), tp2: pressure(r, { land: [0.5, 0.6], lift: [0.2, 0.3], inLen: [0.1, 0.2], outLen: [0.3, 0.4] }),
    };
    if (this.text) { this.note = h('div', 'k-note k-dim', this.el); this.ln = h('div', 'k-ln', this.note, this.text); }
  }
  update(t) {
    if (!this._on(t)) { this._hide(); return; }
    const s = this.scene, u = this.u, o = this.o, R = this.r;
    const pa = s.project(this.a), pb = s.project(this.b), pm = s.project(this.lnglat);
    if (!pa.visible || !pb.visible) { this._hide(); return; }
    const fade = Math.min(pa.fade, pb.fade, pm.fade);
    // the true shortest path, projected; pushed sideways by `offset` and bowed a hair, as a hand rules it
    let pts = this.gc.map((c) => { const q = s.project(c); return [q.x, q.y]; });
    const dx = pb.x - pa.x, dy = pb.y - pa.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    const off = (o.offset ?? 0) * u, bow = Math.max(-3 * u, Math.min(3 * u, R.bow * L));
    pts = pts.map(([x, y], i) => { const f = i / (pts.length - 1), k = off + bow * 4 * f * (1 - f); return [x + nx * k, y + ny * k]; });
    const len = lengthOf(pts), g0 = (o.gap ?? this.gaps[0]) * u, g1 = (o.gap ?? this.gaps[1]) * u;
    const line = g0 > 0 || g1 > 0 ? trim(pts, g0, len - g1) : pts;
    if (line.length < 2) { this._hide(); return; }
    const W = (o.width ?? 2.8) * u, T = 10 * u;
    const tick = (p, i0, i1, tilt, l) => {
      const a = line[i0], b = line[i1];
      let tx = b[0] - a[0], ty = b[1] - a[1];
      const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      const c = Math.cos(tilt), sn = Math.sin(tilt), px = -ty * c - tx * sn, py = tx * c - ty * sn;
      return [[p[0] - px * T * l, p[1] - py * T * l], [p[0] + px * T * l * 0.9, p[1] + py * T * l * 0.9]];
    };
    const n = line.length, P = prog(t, this.at, this.dur);
    const [k0, k1] = this.ticks, list = [{ pts: line, w: W, prof: R.prof, t0: k0 ? 0.12 : 0, t1: k1 ? 0.86 : 1, pen: RULE, turn: 0 }];
    const tk = (p) => [p[0], [lerp(p[0][0], p[1][0], 0.5), lerp(p[0][1], p[1][1], 0.5)], p[1]];
    if (k0) list.push({ pts: tk(tick(line[0], 0, 1, R.t1, R.l1)), w: W * 1.05, prof: R.tp1, t0: 0, t1: 0.1 });
    if (k1) list.push({ pts: tk(tick(line[n - 1], n - 2, n - 1, R.t2, R.l2)), w: W * 1.05, prof: R.tp2, t0: 0.89, t1: 1 });
    this._setD(this._strokes(list, P));
    this._setT(0, 0);
    if (this.note) {
      // written above the middle of the line, along it while it is closer to level than 40°, else level
      const mid = trim(line, 0, lengthOf(line) / 2), M = mid[mid.length - 1], Q = mid[Math.max(0, mid.length - 3)];
      let ang = Math.atan2(M[1] - Q[1], M[0] - Q[0]);
      if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
      const level = Math.abs(ang) > 0.7;
      const rot = level ? 0 : ang, gap = 10 * u, ux = Math.sin(rot), uy = -Math.cos(rot); // "up" across the line
      let tr;
      if (level) { const side = nx * (ny < 0 ? 1 : -1) >= 0 ? 1 : -1; tr = `translate(${(M[0] + side * (gap + W)).toFixed(1)}px, ${M[1].toFixed(1)}px) translate(${side > 0 ? 0 : -100}%, -50%)`; }
      else tr = `translate(${(M[0] + ux * gap).toFixed(1)}px, ${(M[1] + uy * gap).toFixed(1)}px) rotate(${rot.toFixed(4)}rad) translate(-50%, -100%)`;
      if (tr !== this._ntr) { this.note.style.transform = tr; this._ntr = tr; }
      writeOn(this.ln, prog(t, this.at + this.dur * 0.72, clamp(0.35 + String(this.text).length * 0.03, 0.45, 0.9)));
    }
    this._show(fade * (1 - this._out(t)));
  }
}
