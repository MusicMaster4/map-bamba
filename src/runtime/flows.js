// Map-space storytelling devices: tapered thrust arrows and the day/night terminator.
import { Timed } from './layers.js';
import { ease as getEase, prog, clamp, check } from './ease.js';
import { PathMetric, lineCoords, spline, unwrap, mercX, mercY, unmercX, unmercY } from './geo.js';
import { mix } from './color.js';

const SLOT = { low: '@low', mid: '@mid', top: '@top', over: undefined };
const slotId = (s) => { if (!(s in SLOT)) throw new Error(`Unknown slot "${s}". Valid: low (under water & roads), mid (over roads), top (under labels), over (above everything)`); return SLOT[s]; };
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const EARTH_KM = 40075.017;
const fadeOut = (el, t) => (el.end === null ? 1 : 1 - getEase('inOutCubic')(prog(t, el.end, el.outDur)));

// ============================================================================================
// s.thrust(path, o): the tapered arrow of campaign, migration and storm maps
// ============================================================================================

/** Default advance: leaves with intent (no slow ease-in), arrives on a long soft landing. */
const advance = (p) => 0.8 * (1 - (1 - p) ** 2.6) + 0.2 * p * p * (3 - 2 * p);
const BANDS = 12; // tail → shoulders, for the soft inner gradient (+1 for the arrowhead)
const EDGE = 31; // feature id slot of the outline in each step (ids: step × 32 + slot)

/**
 * A broad arrow that grows along a path, tail fixed, arrowhead intact from the first frame.
 * The geometry is built on the Web-Mercator plane (so its width is even on screen) and precomputed for
 * every frame of the growth; a frame only switches which step is visible (feature-state, no setData).
 */
export class ThrustEl extends Timed {
  constructor(scene, path, o = {}) {
    check(o, ['color', 'width', 'fill', 'taper', 'head', 'stroke', 'glow', 'gradient', 'settle', 'slot', 'smooth', 'opacity'], 's.thrust()');
    super(scene, o, { dur: 3 });
    this.grow = o.ease ? getEase(o.ease) : advance;
    let coords = lineCoords(path).filter((c, i, a) => i === 0 || c[0] !== a[i - 1][0] || c[1] !== a[i - 1][1]).map((c) => [c[0], c[1]]);
    if (coords.length < 2) throw new Error('s.thrust(path): the path needs 2+ distinct [lng, lat] points (or a line / LineString Feature)');
    const sm = o.smooth ?? coords.length <= 12;
    coords = sm && coords.length >= 3 ? spline(coords, 20) : unwrap(coords);
    this.metric = new PathMetric(coords);
    this.coords = this.metric.coords;
    this.km = this.metric.km;
    if (!(this.km > 0)) throw new Error('s.thrust(path): the path has no length');
    const th = scene.theme;
    this.o = { color: th.accent, width: +(this.km * 0.09).toPrecision(2), fill: 0.85, taper: 0.35, head: 1, stroke: true, glow: 0, gradient: 0.45, settle: true, slot: 'top', opacity: 1, ...o };
    const O = this.o;
    if (!(O.width > 0)) throw new Error('s.thrust(): width is the full width at the arrowhead, in km, and must be > 0');
    if (!(O.head > 0)) throw new Error('s.thrust(): head scales the arrowhead (1 = default) and must be > 0');
    if (!(O.taper >= 0 && O.taper <= 2)) throw new Error('s.thrust(): taper is the tail width as a fraction of the body (0 = a point, 0.35 default, > 1 = a broad base); 0..2');
    slotId(O.slot);
    this.settleAmp = O.settle === true ? 0.06 : O.settle === false ? 0 : +O.settle;
    this.settleDur = this.settleAmp ? 0.9 : 0;
    this.hasDraw = true;
    this.id = scene.uid('thrust');
    // the centreline on the mercator plane, with arc length
    const X = this.coords.map((c) => mercX(c[0])), Y = this.coords.map((c) => mercY(c[1]));
    const cum = [0];
    for (let i = 1; i < X.length; i++) cum.push(cum[i - 1] + Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]));
    Object.assign(this, { _X: X, _Y: Y, _cum: cum, _L: cum[cum.length - 1] });
    // width: km at the path's middle latitude → plane units (one scale for the whole arrow: even on screen)
    const lat = this.coords.reduce((a, c) => a + c[1], 0) / this.coords.length;
    this._W = O.width / (EARTH_KM * Math.cos(rad(lat)));
    // samples along each side of the body: ~4 per arrow width of length (smooth bends, few vertices), a multiple of BANDS
    this._n = BANDS * clamp(Math.round((4 * this._L) / this._W / BANDS), 2, 12);
  }
  // ---- timing (the same API as a drawn line, so camera.follow / track, routebar and the checks work) ----
  drawSpan() { return { at: this.at, dur: this.dur }; }
  /** [tail, head] fractions (real distance) at time t. */
  range(t) { return [0, this.grow(prog(t, this.at, this.dur))]; }
  progress(t) { return this.range(t)[1]; }
  /** [lng, lat] of the arrow's tip at time t. */
  headAt(t) { return this.metric.at(this.range(t)[1]); }
  kmAt(lnglat) { return this.metric.fractionOf(lnglat) * this.km; }
  /** When the tip reaches a place ([lng, lat], snapped to the path) or a fraction 0..1. */
  timeAt(target) {
    const f = typeof target === 'number' ? target : this.metric.fractionOf(target);
    let lo = this.at, hi = this.at + this.dur;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (this.range(m)[1] >= f) hi = m; else lo = m; }
    return +hi.toFixed(3);
  }
  /** Head swell on arrival (1 = none): rises as the tip lands, settles back. */
  _hs(t) {
    if (!this.settleAmp) return 1;
    const a = this.at + 0.8 * this.dur, x = (t - a) / (0.2 * this.dur + this.settleDur);
    return x <= 0 || x >= 1 ? 1 : 1 + this.settleAmp * Math.sin(Math.PI * x ** 0.75) ** 2;
  }
  _P(s) {
    const c = this._cum, n = c.length - 1;
    s = clamp(s, 0, this._L);
    let lo = 0, hi = n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
    const k = (s - c[lo]) / (c[hi] - c[lo] || 1);
    return [this._X[lo] + (this._X[hi] - this._X[lo]) * k, this._Y[lo] + (this._Y[hi] - this._Y[lo]) * k];
  }
  /** Unit tangent at arc length s, averaged over ±w (wide windows round off tight bends on the inner side). */
  _T(s, w) {
    const a = this._P(s - w), b = this._P(s + w), dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  }
  /** The arrow with its tip at plane arc length D: { bands: [ring…], alpha: […], outline: ring } in [lng, lat]. */
  _shape(D, hs) {
    const o = this.o, W0 = this._W, Hl0 = W0 * 0.95 * o.head;
    const k = Math.min(1, D / (2.6 * Hl0)); // a short arrow is a small whole arrow, growing as it advances
    const Wh = W0 * k * hs, Hl = Hl0 * k, half = 0.5 * 0.56 * W0 * k, tp = o.taper;
    const Sb = D - Hl, back = 0.2 * Hl, eps = this._L / 2000;
    const hw = (u) => half * (tp + (1 - tp) * (1 - (1 - u) ** 1.8));
    const L = [], R = [], S = [];
    const BODY_N = this._n;
    for (let i = 0; i <= BODY_N; i++) {
      const s = (Sb * i) / BODY_N, h = hw(i / BODY_N), p = this._P(s), T = this._T(s, Math.max(h * 1.1, eps)), n = [-T[1], T[0]];
      let l = [p[0] + n[0] * h, p[1] + n[1] * h], r = [p[0] - n[0] * h, p[1] - n[1] * h];
      // a side that would fold back on a tight bend holds its last point instead (a clean inner corner)
      if (i) {
        const pl = L[i - 1], pr = R[i - 1];
        if ((l[0] - pl[0]) * T[0] + (l[1] - pl[1]) * T[1] <= 0) l = pl.slice();
        if ((r[0] - pr[0]) * T[0] + (r[1] - pr[1]) * T[1] <= 0) r = pr.slice();
      }
      L.push(l); R.push(r); S.push(s);
    }
    // arrowhead: barbs swept slightly back of the shoulders, sides following the path to the tip
    const HL = [], HR = [], m = 5;
    for (let j = 0; j < m; j++) {
      const v = j / m, s = Sb - back + v * (D - Sb + back), h = (Wh / 2) * (1 - v) ** 0.92, p = this._P(s), T = this._T(s, Math.max(Hl * 0.35, eps)), n = [-T[1], T[0]];
      HL.push([p[0] + n[0] * h, p[1] + n[1] * h]); HR.push([p[0] - n[0] * h, p[1] - n[1] * h]);
    }
    const tip = this._P(D);
    const ll = (q) => [+unmercX(q[0]).toFixed(6), +unmercY(q[1]).toFixed(6)];
    const close = (r) => { r.push(r[0]); return r.map(ll); };
    const bands = [], alpha = [], per = BODY_N / BANDS;
    for (let g = 0; g < BANDS; g++) {
      const i0 = g * per, i1 = (g + 1) * per;
      bands.push(close([...L.slice(i0, i1 + 1), ...R.slice(i0, i1 + 1).reverse()]));
      const u = (S[i0] + S[i1]) / 2 / D;
      alpha.push(1 - o.gradient * (1 - u) ** 1.3);
    }
    bands.push(close([L[BODY_N], ...HL, tip, ...HR.reverse(), R[BODY_N]]));
    alpha.push(1);
    HR.reverse();
    const outline = close([...L, ...HL, tip, ...HR.reverse(), ...R.slice().reverse()]);
    return { bands, alpha, outline };
  }
  /** Step index shown at time t (0 = nothing yet). */
  _step(t) { return t < this.at ? 0 : clamp(Math.round((t - this.at) * this._fps), 0, this._K); }
  _build() {
    const fps = (this._fps = this.scene.fps || 30);
    const span = this.dur + this.settleDur;
    const K = (this._K = Math.max(1, Math.ceil(span * fps)));
    const feats = [], gA = clamp(this.o.gradient);
    this.o.gradient = gA;
    for (let i = 1; i <= K; i++) {
      const t = this.at + Math.min(span, i / fps);
      const D = this.metric.mercFraction(this.range(t)[1]) * this._L;
      if (D <= this._L * 1e-5) continue;
      const sh = this._shape(D, this._hs(t));
      sh.bands.forEach((ring, j) => feats.push({ type: 'Feature', id: i * 32 + j, properties: { k: 'b', a: +sh.alpha[j].toFixed(3) }, geometry: { type: 'Polygon', coordinates: [ring] } }));
      feats.push({ type: 'Feature', id: i * 32 + EDGE, properties: { k: 'e' }, geometry: { type: 'Polygon', coordinates: [sh.outline] } });
    }
    this._ids = (i) => [...Array.from({ length: BANDS + 1 }, (_, j) => i * 32 + j), i * 32 + EDGE];
    return { type: 'FeatureCollection', features: feats };
  }
  mount(map) {
    const o = this.o, th = this.scene.theme, before = slotId(o.slot);
    map.addSource(this.id, { type: 'geojson', data: this._build(), tolerance: 0.02, buffer: 32 });
    const v = ['coalesce', ['feature-state', 'v'], 0];
    const edge = o.stroke === false ? o.color : typeof o.stroke === 'string' ? o.stroke : mix(o.color, th.dark ? '#ffffff' : '#000000', th.dark ? 0.32 : 0.22);
    if (o.glow) {
      const g = o.glow === true ? 1 : +o.glow;
      map.addLayer({ id: this.id + '-glow', type: 'line', source: this.id, filter: ['==', ['get', 'k'], 'e'], layout: { 'line-join': 'round' }, paint: { 'line-color': o.color, 'line-width': 9, 'line-blur': 8, 'line-opacity': ['*', v, (th.dark ? 0.28 : 0.18) * g], ...(th.dark ? { 'line-layer-blend': 'plus-lighter' } : {}) } }, before);
    }
    // bands share edges: no antialiasing between them (it would leave hairline seams); the outline smooths the rim
    map.addLayer({ id: this.id, type: 'fill', source: this.id, filter: ['==', ['get', 'k'], 'b'], paint: { 'fill-color': o.color, 'fill-antialias': false, 'fill-opacity': ['*', v, ['get', 'a'], o.fill] } }, before);
    map.addLayer({ id: this.id + '-edge', type: 'line', source: this.id, filter: ['==', ['get', 'k'], 'e'], layout: { 'line-join': 'miter', 'line-miter-limit': 3 }, paint: { 'line-color': edge, 'line-width': o.stroke === false ? 0.8 : 1.1, 'line-opacity': ['*', v, o.stroke === false ? o.fill : 0.9] } }, before);
    this._shown = 0;
    this._v = -1;
  }
  update(t, map) {
    const i = this._step(t);
    const v = i ? +(clamp((t - this.at) / 0.2) * fadeOut(this, t) * this.o.opacity).toFixed(4) : 0;
    if (i === this._shown && v === this._v) return;
    if (this._shown && this._shown !== i) for (const id of this._ids(this._shown)) map.setFeatureState({ source: this.id, id }, { v: 0 });
    if (i) for (const id of this._ids(i)) map.setFeatureState({ source: this.id, id }, { v });
    this._shown = i;
    this._v = v;
  }
}

// ============================================================================================
// s.daylight(o): the night side of the Earth
// ============================================================================================

/**
 * Subsolar point [lng, lat] (degrees) for a Date: the low-precision solar coordinates of the Astronomical
 * Almanac (mean longitude + equation of centre, obliquity) and Greenwich mean sidereal time.
 * Good to about 0.02° in latitude and 0.05° in longitude for 1950–2050 — far below a pixel on a world map.
 */
export function subsolar(date) {
  const d = +date / 86400000 + 2440587.5 - 2451545.0; // days from J2000.0
  const g = rad(357.529 + 0.98560028 * d);
  const q = 280.459 + 0.98564736 * d;
  const L = rad(q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const e = rad(23.439 - 0.00000036 * d);
  const ra = deg(Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)));
  const dec = deg(Math.asin(Math.sin(e) * Math.sin(L)));
  const gmst = 280.46061837 + 360.98564736629 * d;
  let lng = (ra - gmst) % 360;
  if (lng < -180) lng += 360;
  if (lng > 180) lng -= 360;
  return [lng, dec];
}
/** Altitude of the sun (degrees) seen from [lng, lat] when the subsolar point is `sun`. */
const altitude = (p, sun) => deg(Math.asin(clamp(Math.sin(rad(p[1])) * Math.sin(rad(sun[1])) + Math.cos(rad(p[1])) * Math.cos(rad(sun[1])) * Math.cos(rad(p[0] - sun[0])), -1, 1)));

/**
 * The region where the sun is more than h degrees below the horizon, as one polygon: the small circle of
 * radius 90° − h around the antisolar point, sampled evenly along its length. A cap over a pole is cut
 * where it crosses the antimeridian and closed along the pole, so it spans exactly −180…180 (no seam
 * inside the world, on the flat map or the globe); one that is not simply wraps like any other shape.
 */
const CAP_N = 240;
function nightCap(sun, h) {
  const rho = rad(90 - h), latA = rad(-sun[1]), lngA = rad(sun[0] + 180);
  const pts = [];
  for (let i = 0; i < CAP_N; i++) {
    const b = (2 * Math.PI * i) / CAP_N;
    const la = Math.asin(Math.sin(latA) * Math.cos(rho) + Math.cos(latA) * Math.sin(rho) * Math.cos(b));
    const lo = lngA + Math.atan2(Math.sin(b) * Math.sin(rho) * Math.cos(latA), Math.cos(rho) - Math.sin(latA) * Math.sin(la));
    pts.push([(((deg(lo) + 180) % 360) + 360) % 360 - 180, deg(la)]);
  }
  const pole = Math.PI / 2 - Math.abs(latA) < rho - 1e-9 ? Math.sign(latA) || 1 : 0;
  const r6 = (q) => [+q[0].toFixed(5), +q[1].toFixed(5)];
  if (!pole) { const ring = unwrap(pts).map(r6); ring.push(ring[0]); return ring; }
  // polar: start just after the antimeridian crossing, run once around, close over the pole
  let j = pts.findIndex((q, i) => Math.abs(pts[(i + 1) % CAP_N][0] - q[0]) > 180);
  if (j < 0) j = 0;
  const seq = unwrap([...pts.slice(j + 1), ...pts.slice(0, j + 1)]);
  const a = seq[0], z = seq[seq.length - 1];
  const s0 = a[0] < 0 ? -180 : 180, s1 = -s0; // the run goes from one side of the world to the other
  const cross = (p, q, x) => { const k = (x - p[0]) / (q[0] - p[0] || 1); return [x, p[1] + (q[1] - p[1]) * k]; };
  const start = cross([z[0] - (z[0] > a[0] ? 360 : -360), z[1]], a, s0), end = cross(z, [a[0] + (z[0] > a[0] ? 360 : -360), a[1]], s1);
  const P = 90 * pole;
  const ring = [start, ...seq, end, [s1, P], [s0, P], start].map(r6);
  return ring;
}

/**
 * The night side of the Earth at a moment (`date`) or over a stretch of time (`from` → `to`, run between
 * `at` and `at + dur`). The edge is a gradient through the twilights down to 18° (astronomical night).
 *
 * Drawn as one small raster: a canvas covering the Web-Mercator world, where each pixel's shade comes from
 * the sun's altitude there (one multiply-add and a table lookup per pixel), uploaded as a texture when the
 * sun has moved. No geometry is re-tiled per frame, so a running clock costs about as much as a fixed one.
 */
const NIGHT_W = 1024, NIGHT_H = 768, LUT_N = 4096;
export class DaylightEl extends Timed {
  constructor(scene, o = {}) {
    check(o, ['date', 'from', 'to', 'opacity', 'twilight', 'color', 'slot'], 's.daylight()');
    const fixed = o.date != null;
    if (fixed === (o.from != null || o.to != null)) throw new Error("s.daylight(): pass either { date: '2026-06-21T12:00Z' } (a moment) or { from, to, at, dur } (time runs)");
    if (!fixed && (o.from == null || o.to == null)) throw new Error('s.daylight(): time running needs both from and to (dates or ISO strings)');
    super(scene, o, { dur: fixed ? 1 : 10, ease: 'linear' });
    const ms = (v, k) => { const x = +new Date(v); if (!Number.isFinite(x)) throw new Error(`s.daylight(): ${k} is not a date: ${JSON.stringify(v)} (use an ISO string with a zone, e.g. '2026-06-21T12:00Z')`); return x; };
    this.fixed = fixed;
    this.t0 = ms(fixed ? o.date : o.from, fixed ? 'date' : 'from');
    this.t1 = fixed ? this.t0 : ms(o.to, 'to');
    this.run = o.ease ? getEase(o.ease) : (p) => p;
    const th = scene.theme;
    this.o = { color: th.dark ? '#050d22' : '#1b2740', opacity: th.dark ? 0.62 : 0.32, twilight: true, slot: 'mid', ...o };
    slotId(this.o.slot);
    const tw = this.o.twilight;
    const depth = (this.depth = tw === true ? 18 : tw === false ? 0 : +tw);
    if (!(depth >= 0 && depth <= 18)) throw new Error('s.daylight(): twilight is true (down to 18°, astronomical), false (a single edge) or a depth in degrees 0..18 (6 civil, 12 nautical)');
    if (!(this.o.opacity >= 0 && this.o.opacity <= 1)) throw new Error('s.daylight(): opacity is the shade of full night, 0..1');
    this.id = scene.uid('daylight');
  }
  /** The moment shown at time t (Date). */
  timeAt(t) { return new Date(this.fixed ? this.t0 : this.t0 + (this.t1 - this.t0) * this.run(prog(t, this.at, this.dur))); }
  /** Subsolar point [lng, lat] at time t. */
  sunAt(t) { return subsolar(this.timeAt(t)); }
  /** Altitude of the sun (degrees) at a place at time t. */
  altitude(lnglat, t) { return altitude(lnglat, this.sunAt(t)); }
  /** Is it night (the sun below the horizon, after official sunset) at [lng, lat] at time t? */
  isNight(lnglat, t) { return this.altitude(lnglat, t) < -0.833; }
  /** The night (sun more than `below` degrees under the horizon; default: after sunset) at time t, as a GeoJSON Feature. */
  night(t, below = 0.833) { const r = nightCap(this.sunAt(t), below); return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: r ? [r] : [] } }; }
  drawSpan() { return this.fixed ? null : { at: this.at, dur: this.dur }; }
  /** Shade (0..1, of full night) for a sun altitude in degrees: a soft step at sunset, then the twilights deepening. */
  _shade(alt) {
    const d = -alt - 0.833; // degrees past official sunset
    if (!this.depth) return smooth((d + 0.45) / 0.9);
    if (d < 0) return 0.14 * smooth((d + 0.45) / 0.45);
    return 0.14 + 0.86 * smooth(d / this.depth) ** 0.8;
  }
  mount(map) {
    const o = this.o, c = (this.canvas = document.createElement('canvas'));
    c.width = NIGHT_W; c.height = NIGHT_H;
    this.ctx = c.getContext('2d', { willReadFrequently: false });
    this.img = this.ctx.createImageData(NIGHT_W, NIGHT_H);
    this.px = new Uint32Array(this.img.data.buffer);
    // per-row sin/cos of latitude (rows are even in mercator y), per-column cos/sin of longitude
    this._sl = new Float64Array(NIGHT_H); this._cl = new Float64Array(NIGHT_H);
    const y0 = mercY(85.051129), y1 = mercY(-85.051129);
    for (let j = 0; j < NIGHT_H; j++) { const la = rad(unmercY(y0 + ((j + 0.5) / NIGHT_H) * (y1 - y0))); this._sl[j] = Math.sin(la); this._cl[j] = Math.cos(la); }
    this._cx = new Float64Array(NIGHT_W); this._sx = new Float64Array(NIGHT_W);
    for (let i = 0; i < NIGHT_W; i++) { const ln = rad(-180 + (360 * (i + 0.5)) / NIGHT_W); this._cx[i] = Math.cos(ln); this._sx[i] = Math.sin(ln); }
    // sin(altitude) → RGBA (little-endian ABGR), the colour premultiplied by nothing: MapLibre premultiplies
    const rgb = parseHex(o.color), lut = (this.lut = new Uint32Array(LUT_N + 1));
    for (let k = 0; k <= LUT_N; k++) {
      const a = Math.round(255 * clamp(this._shade(deg(Math.asin(clamp(-1 + (2 * k) / LUT_N, -1, 1))))));
      lut[k] = ((a << 24) | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]) >>> 0;
    }
    const E = 85.051129;
    map.addSource(this.id, { type: 'canvas', canvas: c, animate: false, coordinates: [[-180, E], [180, E], [180, -E], [-180, -E]] });
    map.addLayer({ id: this.id, type: 'raster', source: this.id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, slotId(o.slot));
    this._key = null;
    this._op = -1;
    this._dirty = false;
  }
  _paint(sun) {
    const sd = Math.sin(rad(sun[1])), cd = Math.cos(rad(sun[1])), cs = Math.cos(rad(sun[0])), ss = Math.sin(rad(sun[0]));
    const { px, lut, _sl: sl, _cl: cl, _cx: cx, _sx: sx } = this, K = LUT_N / 2;
    // cos(λ − λs) per column, then sin(alt) = sinφ sinδ + cosφ cosδ cos(λ − λs) per pixel
    const ch = this._ch || (this._ch = new Float64Array(NIGHT_W));
    for (let i = 0; i < NIGHT_W; i++) ch[i] = cd * (cx[i] * cs + sx[i] * ss);
    for (let j = 0, p = 0; j < NIGHT_H; j++) {
      const a = sl[j] * sd, b = cl[j];
      for (let i = 0; i < NIGHT_W; i++, p++) px[p] = lut[((a + b * ch[i] + 1) * K) | 0];
    }
    this.ctx.putImageData(this.img, 0, 0);
  }
  update(t, map) {
    const v = smooth((t - this.at) / 0.8) * fadeOut(this, t);
    const op = +(v * this.o.opacity).toFixed(4);
    if (op !== this._op) { map.setPaintProperty(this.id, 'raster-opacity', op); this._op = op; }
    if (op <= 0) return;
    const sun = this.sunAt(t), key = sun[0].toFixed(3) + ',' + sun[1].toFixed(3);
    if (key === this._key) return;
    this._key = key;
    this._paint(sun);
    // upload the canvas on this frame only (a playing canvas source re-uploads on every draw)
    const src = map.getSource(this.id);
    src.play();
    this._dirty = src;
  }
  dom() { if (this._dirty) { this._dirty._playing = false; this._dirty = false; } }
}
const parseHex = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c).trim()); if (!m) throw new Error(`s.daylight(): color must be a #rrggbb hex colour, got ${JSON.stringify(c)}`); const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
