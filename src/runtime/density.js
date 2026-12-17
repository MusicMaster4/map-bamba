// Density: "where is it dense?" answered on the map.
//   s.heat(points, o)   a heat surface (MapLibre heatmap) that accumulates point by point
//   s.hexbin(points, o) points binned into a hexagonal grid, as flat cells or 2.5D columns
import { ease as getEase, prog, clamp, check } from './ease.js';
import { mercX, mercY, unmercX, unmercY } from './geo.js';
import { parse, toHex } from './color.js';
import { Timed } from './layers.js';

const SLOT = { low: '@low', mid: '@mid', top: '@top', over: undefined };
const slotId = (s) => { if (!(s in SLOT)) throw new Error(`Unknown slot "${s}". Valid: low (under water & roads), mid (over roads), top (under labels), over (above everything)`); return SLOT[s]; };
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const EARTH = 40075.016686; // km around the equator (one Web-Mercator unit)

// ---- items: [[lng, lat], …] | [{ lng, lat, … }] | GeoJSON points ----
function rowsOf(items, what) {
  const list = items && items.type === 'FeatureCollection' ? items.features : items;
  if (!Array.isArray(list) || !list.length) throw new Error(`${what}: pass a non-empty list of points ([[lng, lat], …], [{ lng, lat, … }] or a GeoJSON FeatureCollection)`);
  return list.map((it, i) => {
    const d = it && it.type === 'Feature' ? { ...it.properties, lng: it.geometry.coordinates[0], lat: it.geometry.coordinates[1] } : Array.isArray(it) ? { lng: it[0], lat: it[1], value: it[2] } : it;
    if (!d || typeof d.lng !== 'number' || typeof d.lat !== 'number') throw new Error(`${what}: item ${i} has no lng/lat`);
    return d;
  });
}
const fnOf = (v) => (typeof v === 'function' ? v : () => v);
/** Mean latitude and the ground km per Web-Mercator unit there. */
function frameOf(rows) {
  const lat = rows.reduce((a, d) => a + d.lat, 0) / rows.length;
  return { lat, kmPerUnit: EARTH * Math.cos((lat * Math.PI) / 180) };
}

// ---- perceptual colour (OKLab), so ramps step evenly in lightness ----
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const gam = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function toLab(c) {
  const [r, g, b] = parse(c).map((v, i) => (i < 3 ? lin(v) : v));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLab([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => Math.max(0, Math.min(255, gam(Math.max(0, v)))));
}
/** The accent moved to lightness L with its chroma scaled by k (same hue). */
const lighten = (rgb, d) => { const [L, a, b] = toLab(rgb); return fromLab([clamp(L + d), a, b]); };
const shift = (c, L, k) => { const [, a, b] = toLab(c); return toHex(fromLab([L, a * k, b * k])); };
/**
 * Default density ramp for a theme: a dim, desaturated accent → the accent → a core. On dark grounds the
 * core is a pale near-white; on light grounds (paper) it is a deep shade of the accent: density always
 * moves away from the background.
 */
function defaultStops(th) {
  const A = th.accent, L = toLab(A)[0];
  if (th.dark) return [shift(A, Math.max(0.34, L * 0.56), 0.42), A, shift(A, 0.965, 0.16)];
  const Lb = toLab(th.bg)[0];
  return [shift(A, L + (Lb - L) * 0.42, 0.6), A, shift(A, L * 0.52, 0.85)];
}
/** (0..1) → [r, g, b] along colour stops, interpolated in OKLab; the middle stop sits at `mid`. */
function rampFn(stops, mid = 0.5) {
  const labs = stops.map(toLab), n = labs.length;
  const pos = n === 3 ? [0, mid, 1] : labs.map((_, i) => i / (n - 1));
  return (u) => {
    u = clamp(u);
    let i = 0;
    while (i < n - 2 && u > pos[i + 1]) i++;
    const k = (u - pos[i]) / (pos[i + 1] - pos[i] || 1), a = labs[i], b = labs[i + 1];
    return fromLab([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
  };
}
const rgbaCss = (c, a) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${+clamp(a).toFixed(3)})`;
const hexOf = (c) => toHex(c);
function checkColors(c, what) {
  if (!Array.isArray(c) || c.length < 2) throw new Error(`${what}: colors must be an array of 2+ colours (low → high)`);
  for (const x of c) parse(x);
}

/** value → 0..1 on a linear / sqrt / log scale between domain[0] and domain[1]. */
function scaler(domain, scale) {
  if (!['linear', 'log', 'sqrt'].includes(scale)) throw new Error(`Unknown scale "${scale}". Valid: linear, sqrt, log`);
  const [lo, hi] = domain;
  const f = scale === 'log' ? (v) => Math.log10(Math.max(1e-9, v)) : scale === 'sqrt' ? (v) => Math.sqrt(Math.max(0, v)) : (v) => v;
  const a = f(lo), b = f(hi);
  return (v) => (Number.isFinite(v) ? (b === a ? 1 : clamp((f(v) - a) / (b - a))) : 0);
}

// =====================================================================================================
/**
 * Heat surface from points (MapLibre `heatmap`), building up point by point.
 * o = { radius: px at the scene's zoom | { km } (default: automatic, from the data's spacing), weight: 'field' | (d, i) => n,
 *       intensity: 1 (× the automatic calibration), colors: [low, mid, core], opacity: 0.85, at, dur: 4,
 *       grow: 'order' (data order over dur) | false (whole surface eases in) | (d, i) => seconds, fade, slot }
 */
export class HeatEl extends Timed {
  constructor(scene, items, o = {}) {
    check(o, ['radius', 'weight', 'intensity', 'colors', 'opacity', 'grow', 'fade', 'slot'], 's.heat()');
    const atFn = typeof o.at === 'function' ? o.at : null;
    super(scene, { ...o, at: atFn ? undefined : o.at }, { dur: 4, ease: 'outCubic' });
    const th = scene.theme;
    this.o = { intensity: 1, opacity: 0.85, grow: 'order', slot: scene.cfg.buildings === '3d' ? 'mid' : 'top', ...o };
    slotId(this.o.slot);
    const g = this.o.grow;
    if (!(g === 'order' || g === false || g === 'none' || typeof g === 'function')) throw new Error(`s.heat(): grow must be 'order' (points arrive in data order over dur), false (the whole surface eases in) or (d, i) => seconds. Got ${JSON.stringify(g)}`);
    const r = this.o.radius;
    if (!(r == null || r > 0 || (r && typeof r === 'object' && r.km > 0))) throw new Error('s.heat(): radius is px at the scene\'s zoom (e.g. 28) or { km: 2 } (a real distance; the surface then keeps its look at every zoom)');
    if (o.colors) checkColors(o.colors, 's.heat()');
    this.colors = o.colors || defaultStops(th);

    const rows = rowsOf(items, 's.heat()');
    const w = o.weight == null ? () => 1 : typeof o.weight === 'string' ? (d) => +d[o.weight] : typeof o.weight === 'function' ? o.weight : null;
    if (!w) throw new Error("s.heat(): weight must be a property name or (d, i) => number");
    let pts = rows.map((d, i) => ({ d, i, w: +w(d, i) })).filter((p) => Number.isFinite(p.w) && p.w > 0);
    if (!pts.length) throw new Error('s.heat(): no point has a positive weight');
    const mean = pts.reduce((a, p) => a + p.w, 0) / pts.length;
    for (const p of pts) p.w /= mean; // weights relative to the average point (intensity keeps its meaning)
    // when each point arrives
    const tf = typeof g === 'function' ? g : atFn;
    const global = !tf && (g === false || g === 'none');
    pts.forEach((p, n) => { p.t = tf ? +tf(p.d, p.i) : global ? this.at : this.at + (n / pts.length) * this.dur; });
    if (pts.some((p) => !Number.isFinite(p.t))) throw new Error('s.heat(): grow / at must return a number of seconds for every point');
    this.points = pts;
    this.global = global;
    const t0 = Math.min(...pts.map((p) => p.t)), t1 = Math.max(...pts.map((p) => p.t));
    this.fade = o.fade ?? clamp(((t1 - t0) / pts.length) * 8, 0.45, 1.2);
    if (!global) { this.at = t0; this.dur = t1 - t0 + this.fade; }
    this.span = [t0, t1 + this.fade];
    this.frame = frameOf(rows);
    this.id = scene.uid('heat');
  }
  drawSpan() { return { at: this.at, dur: this.dur }; }
  /** Number of points arrived by time t. */
  countAt(t) { let n = 0; for (const p of this.points) if (p.t <= t) n++; return n; }
  /** Radius in km of each point's footprint (known after the first frame when radius was given in px). */
  get km() { return this._km; }

  // the radius in km: given, or from the data's spacing (2× the median distance to the 6th nearest neighbour)
  _resolveKm() {
    const r = this.o.radius, { kmPerUnit } = this.frame;
    if (r && typeof r === 'object') return r.km;
    if (typeof r === 'number') {
      const z = this.scene.camera.state(this.at).zoom;
      return (r * kmPerUnit) / (512 * 2 ** z);
    }
    const P = this.points, n = P.length;
    if (n < 2) return 1;
    const xy = P.map((p) => [mercX(p.d.lng) * kmPerUnit, mercY(p.d.lat) * kmPerUnit]);
    const K = Math.min(6, n - 1), step = Math.max(1, Math.floor(n / 400)), nn = [];
    for (let i = 0; i < n; i += step) {
      const best = [];
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const dx = xy[i][0] - xy[j][0], dy = xy[i][1] - xy[j][1], d = dx * dx + dy * dy;
        if (best.length < K || d < best[best.length - 1]) { best.push(d); best.sort((a, b) => a - b); if (best.length > K) best.pop(); }
      }
      nn.push(Math.sqrt(best[best.length - 1]));
    }
    nn.sort((a, b) => a - b);
    return Math.max(0.02, (nn[Math.floor(nn.length / 2)] || 0.3) * 2);
  }
  // peak of the summed kernels (MapLibre's: 0.3989·w·exp(-4.5 (d/r)²)) over the whole data, on a grid
  _peak(km) {
    const { kmPerUnit } = this.frame, cell = km / 3, m = new Map();
    for (const p of this.points) {
      const x = (mercX(p.d.lng) * kmPerUnit) / cell, y = (mercY(p.d.lat) * kmPerUnit) / cell, cx = Math.round(x), cy = Math.round(y);
      for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) {
        const dx = (cx + i - x) / 3, dy = (cy + j - y) / 3, d2 = dx * dx + dy * dy;
        if (d2 > 2.6) continue;
        const k = (cx + i) * 1e7 + (cy + j);
        m.set(k, (m.get(k) || 0) + 0.3989 * p.w * Math.exp(-4.5 * d2));
      }
    }
    // a high quantile of the hot cells rather than the single maximum: one outlier (a food court, twenty
    // points on one address) would otherwise leave the rest of the surface dim
    const v = [...m.values()], max = Math.max(...v), hot = v.filter((x) => x > max * 0.04).sort((a, b) => a - b);
    return hot.length ? Math.max(max * 0.35, hot[Math.floor((hot.length - 1) * 0.985)]) : max || 1;
  }
  _resolve(map) {
    const km = (this._km = this._resolveKm());
    // the densest spot just reaches the core of the ramp
    this._I = (0.8 / this._peak(km)) * this.o.intensity;
    // radius follows the ground (zoom-invariant look) inside LO..HI px; outside, intensity compensates
    // for the overlap the clamp adds or removes, so the surface neither blows out nor breaks into blobs
    const LO = 5, HI = 190, C = this.frame.kmPerUnit;
    const zAt = (px) => Math.log2((px * C) / (km * 512));
    this._zLo = zAt(LO); this._zHi = zAt(HI);
    map.setPaintProperty(this.id, 'heatmap-radius', ['interpolate', ['exponential', 2], ['zoom'], this._zLo, LO, this._zHi, HI]);
  }
  _intensity(m) {
    const I = this._I * m, zLo = this._zLo, zHi = this._zHi, st = [];
    for (let z = zLo - 6; z < zLo; z += 0.5) st.push(z, I * 2 ** (-1.7 * (zLo - z)));
    st.push(zLo, I);
    if (zHi > zLo + 0.01) st.push(zHi, I);
    for (let z = zHi + 0.5; z <= zHi + 4; z += 0.5) st.push(z, I * 2 ** (z - zHi));
    return ['interpolate', ['linear'], ['zoom'], ...st];
  }
  /** heatmap-color: transparent → dim accent → accent → core; alpha eases in from 0 (no band at the edge). */
  _colorExpr() {
    const f = rampFn(this.colors, 0.5), out = ['interpolate', ['linear'], ['heatmap-density']];
    const xs = [0, 0.015, 0.035, 0.06, 0.09, 0.13, 0.18, 0.24, 0.31, 0.39, 0.48, 0.58, 0.68, 0.78, 0.88, 1];
    for (const x of xs) {
      const a = x === 0 ? 0 : 0.94 * smooth(x / 0.62) ** 0.85;
      out.push(x, rgbaCss(f(clamp((x - 0.04) / 0.96) ** 1.15), a));
    }
    return out;
  }
  mount(map) {
    const o = this.o;
    const feats = this.points.map((p, n) => ({ type: 'Feature', properties: { _w: +p.w.toFixed(4), _t: +p.t.toFixed(4) }, geometry: { type: 'Point', coordinates: [p.d.lng, p.d.lat] } }));
    map.addSource(this.id, { type: 'geojson', data: { type: 'FeatureCollection', features: feats }, buffer: 128 });
    // per-point build-up: weight × eased min(1, (now − _t) / fade), where `now` is a global-state value that
    // changes only while points are arriving
    const now = ['coalesce', ['global-state', this.id], -1e9];
    const x = ['max', 0, ['min', 1, ['/', ['-', now, ['get', '_t']], this.fade]]];
    const weight = this.global ? ['get', '_w'] : ['*', ['get', '_w'], x, x, ['-', 3, ['*', 2, x]]];
    map.addLayer({ id: this.id, type: 'heatmap', source: this.id, paint: { 'heatmap-weight': weight, 'heatmap-radius': 20, 'heatmap-intensity': 1, 'heatmap-color': this._colorExpr(), 'heatmap-opacity': 0 } }, slotId(o.slot));
    this._ok = false;
    this._now = null; this._op = null; this._m = null;
  }
  update(t, map) {
    if (!this._ok) { this._resolve(map); this._ok = true; }
    const out = this.end === null ? 1 : 1 - getEase('inOutCubic')(prog(t, this.end, this.outDur));
    let m = 1, op;
    if (this.global) {
      const v = this.easeIn(prog(t, this.at, this.dur));
      m = 0.2 + 0.8 * v; // the surface spreads as it brightens
      op = this.o.opacity * clamp(v * 2.5) * out;
    } else {
      op = this.o.opacity * out;
      // `now` advances at 15 Hz: each change re-buckets the source (a worker round trip), and a point's
      // fade still gets 7+ steps; at 30 fps this halves the cost and is not visible
      const [a, b] = this.span, now = t < a ? -1e9 : t > b ? 1e9 : +(Math.round(t * 15) / 15).toFixed(4);
      if (now !== this._now) { map.setGlobalStateProperty(this.id, now); this._now = now; }
    }
    const mk = +m.toFixed(3);
    if (mk !== this._m) { map.setPaintProperty(this.id, 'heatmap-intensity', this._intensity(mk)); this._m = mk; }
    op = +op.toFixed(4);
    if (op !== this._op) { map.setPaintProperty(this.id, 'heatmap-opacity', op); this._op = op; }
  }
}

/**
 * Inverse of MapLibre's fill-extrusion lighting for a top face: rgb → the colour to give the layer so the
 * lit top shows rgb (as far as the light allows). Mirrors the fill-extrusion vertex shader.
 */
function topLight(map) {
  let L = {};
  try { L = map.getLight() || {}; } catch { /* default light */ }
  const val = (v, d) => (v == null ? d : Array.isArray(v) && typeof v[0] === 'string' ? d : v);
  const I = val(L.intensity, 0.5), pos = val(L.position, [1.15, 210, 30]), lc = parse(val(L.color, '#ffffff')).slice(0, 3).map((x) => x / 255);
  const dz = Math.max(0, Math.cos((pos[2] * Math.PI) / 180));
  const lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  const shade = (c) => { const D = (1 - I) * (1 - dz) + Math.max(1 - lum(c) + I, 1) * dz; return c.map((x, i) => clamp((x + 0.03) * D * lc[i])); };
  return (rgb) => {
    const want = rgb.map((x) => x / 255);
    let c = want.slice();
    for (let k = 0; k < 8; k++) { const got = shade(c); c = c.map((x, i) => clamp(x + (want[i] - got[i]) * 0.8)); }
    return c.map((x) => x * 255);
  };
}

// =====================================================================================================
/**
 * Points binned into a hexagonal grid (Web-Mercator, pointy-top, axial coordinates): flat cells, or 2.5D
 * columns rising in a wave. hx.bins / hx.top(n) / hx.heightOf(b) / hx.timeOf(b); hx.domain / hx.colors / hx.scale for legends.
 */
export class HexbinEl extends Timed {
  constructor(scene, items, o = {}) {
    check(o, ['size', 'value', 'height', 'colors', 'scale', 'domain', 'min', 'gap', 'stagger', 'order', 'opacity', 'slot'], 's.hexbin()');
    super(scene, o, { dur: 0.9, ease: 'outQuart' });
    const th = scene.theme;
    this.o = { value: 'count', scale: 'sqrt', min: 1, gap: 0.08, order: 'center', slot: scene.cfg.buildings === '3d' ? 'mid' : 'top', ...o };
    slotId(this.o.slot);
    if (o.colors) checkColors(o.colors, 's.hexbin()');
    this.colors = o.colors || defaultStops(th);
    if (!(clamp(this.o.gap, 0, 0.6) === this.o.gap)) throw new Error('s.hexbin(): gap is a fraction of the cell (0..0.6, e.g. 0.08)');
    const rows = rowsOf(items, 's.hexbin()');
    const F = (this.frame = frameOf(rows));
    // cell size: distance between neighbouring centres in km (default: ~1/14 of the data's extent)
    let size = this.o.size;
    if (size == null) {
      const xs = rows.map((d) => mercX(d.lng)), ys = rows.map((d) => mercY(d.lat));
      const ext = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * F.kmPerUnit;
      size = +Math.max(0.05, ext / 14).toPrecision(2);
    }
    if (!(size > 0)) throw new Error('s.hexbin(): size is the cell width in km (distance between neighbouring centres), e.g. 0.6');
    this.size = size;
    const S = size / F.kmPerUnit, R = S / Math.sqrt(3); // in mercator units: centre spacing, circumradius
    // bin (axial q, r with cube rounding)
    const cells = new Map();
    for (const d of rows) {
      const x = mercX(d.lng), y = mercY(d.lat);
      const qf = ((Math.sqrt(3) / 3) * x - y / 3) / R, rf = ((2 / 3) * y) / R;
      let q = Math.round(qf), r = Math.round(rf), s = Math.round(-qf - rf);
      const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(s + qf + rf);
      if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
      const key = q + ',' + r;
      let c = cells.get(key);
      if (!c) cells.set(key, (c = { q, r, items: [] }));
      c.items.push(d);
    }
    // value per cell
    const v = this.o.value;
    let val;
    if (typeof v === 'function') val = v;
    else if (v === 'count') val = (b) => b.count;
    else if (typeof v === 'string' && /^(sum|mean|max):/.test(v)) {
      const [op, field] = v.split(':'), nums = (b) => b.items.map((d) => +d[field]).filter(Number.isFinite);
      val = op === 'sum' ? (b) => nums(b).reduce((a, x) => a + x, 0) : op === 'mean' ? (b) => { const n = nums(b); return n.length ? n.reduce((a, x) => a + x, 0) / n.length : NaN; } : (b) => Math.max(...nums(b));
    } else throw new Error(`s.hexbin(): value must be 'count', 'sum:field', 'mean:field', 'max:field' or (bin) => number. Got ${JSON.stringify(v)}`);
    let bins = [...cells.values()].filter((c) => c.items.length >= this.o.min).map((c) => {
      const cx = R * Math.sqrt(3) * (c.q + c.r / 2), cy = R * 1.5 * c.r;
      const b = { center: [+unmercX(cx).toFixed(6), +unmercY(cy).toFixed(6)], count: c.items.length, items: c.items, q: c.q, r: c.r, _m: [cx, cy] };
      b.value = +val(b);
      return b;
    }).filter((b) => Number.isFinite(b.value));
    if (!bins.length) throw new Error(`s.hexbin(): no cell has at least min = ${this.o.min} point(s); lower min or enlarge size`);
    // sorted: highest value first (ties: west → east, north → south, so the order is deterministic)
    bins.sort((a, b) => b.value - a.value || a.center[0] - b.center[0] || b.center[1] - a.center[1]);
    this.bins = bins;
    // colour spans the values present (the emptiest cell shown is the dim end); heights grow from 0
    const max = bins[0].value, lo = Math.min(...bins.map((b) => b.value));
    this.domain = o.domain || [lo, max];
    this.scale = this.o.scale;
    this._k = scaler(this.domain, this.scale);
    this._kh = scaler([Math.min(0, lo), this.domain[1]], this.scale);
    // 2.5D: tallest column in metres (true = automatic: a quarter of the data's extent)
    const h = this.o.height;
    if (!(h == null || h === false || h === true || h >= 0)) throw new Error('s.hexbin(): height is metres for the tallest column (0 / false = flat cells, true = automatic)');
    const extKm = Math.sqrt(bins.length) * size;
    this.height = h === true ? Math.round(Math.max(size * 1500, extKm * 250)) : +h || 0;
    this.flat = !this.height;
    // entrance order: a wave from the densest cell outward by default
    const ord = this.o.order, top = bins[0]._m;
    const sorters = {
      center: (a, b) => Math.hypot(a._m[0] - top[0], a._m[1] - top[1]) - Math.hypot(b._m[0] - top[0], b._m[1] - top[1]),
      value: (a, b) => b.value - a.value, west: (a, b) => a._m[0] - b._m[0], east: (a, b) => b._m[0] - a._m[0],
      north: (a, b) => a._m[1] - b._m[1], south: (a, b) => b._m[1] - a._m[1], none: () => 0,
    };
    if (typeof ord !== 'function' && !sorters[ord]) throw new Error(`Unknown hexbin order "${ord}". Valid: ${Object.keys(sorters).join(', ')}, or (a, b) => number on bins`);
    const seq = bins.slice().sort(typeof ord === 'function' ? ord : sorters[ord]);
    const stagger = this.o.stagger ?? clamp(2.2 / bins.length, 0.006, 0.06);
    seq.forEach((b, n) => { b.t = +(this.at + n * stagger).toFixed(4); });
    this._rise = this.dur;
    this.dur = (seq.length - 1) * stagger + this._rise;
    // geometry + colour
    const col = rampFn(this.colors, 0.55), g = 1 - this.o.gap, ring = [];
    for (let k = 0; k < 6; k++) { const a = ((60 * k - 30) * Math.PI) / 180; ring.push([R * g * Math.cos(a), R * g * Math.sin(a)]); }
    this.features = bins.map((b, i) => {
      const c = col(this._k(b.value));
      b.color = hexOf(c);
      const hot = lighten(c, th.dark ? 0.1 : -0.08); // the freshly risen top runs a little lighter (same hue)
      const poly = ring.map(([dx, dy]) => [+unmercX(b._m[0] + dx).toFixed(7), +unmercY(b._m[1] + dy).toFixed(7)]);
      poly.reverse(); // counter-clockwise (mercator y points south)
      poly.push(poly[0]);
      return { type: 'Feature', id: i, _rgb: [c, hot], properties: { _c: b.color, _w: hexOf(hot), _h: +this.heightOf(b).toFixed(1), _t: b.t }, geometry: { type: 'Polygon', coordinates: [poly] } };
    });
    for (const b of bins) delete b._m;
    this.id = scene.uid('hex');
  }
  /** The n highest bins (value order), e.g. for pins on the tallest columns. */
  top(n = 3) { return this.bins.slice(0, n); }
  /** Final height of a bin's column in metres (0 for flat cells). */
  heightOf(b) { return this.flat ? 0 : this.height * Math.max(0.03, this._kh(b.value)); }
  /** Time at which a bin has landed (start + rise). */
  timeOf(b) { return +(b.t + this._rise).toFixed(3); }
  /** Colour of a bin (hex). */
  colorOf(b) { return b.color; }
  drawSpan() { return { at: this.at, dur: this.dur }; }
  mount(map) {
    const o = this.o, before = slotId(o.slot);
    // extrusions are lit: MapLibre boosts dark colours on the lit faces (up to ~1.3×) and dims light ones,
    // which flattens a ramp. Pre-compensate so the top faces show the ramp's own colours.
    const lit = this.flat ? null : topLight(map);
    const feats = this.features.map(({ _rgb, ...f }) => (lit ? { ...f, properties: { ...f.properties, _c: hexOf(lit(_rgb[0])), _w: hexOf(lit(_rgb[1])) } } : f));
    map.addSource(this.id, { type: 'geojson', data: { type: 'FeatureCollection', features: feats }, tolerance: 0.05 });
    const st = (n) => ['coalesce', ['feature-state', n], 0];
    const color = ['interpolate', ['linear'], st('h'), 0, ['get', '_c'], 1, ['get', '_w']];
    if (this.flat) {
      map.addLayer({ id: this.id, type: 'fill', source: this.id, paint: { 'fill-color': color, 'fill-opacity': ['*', st('a'), o.opacity ?? 0.92], 'fill-antialias': true } }, before);
    } else {
      // a column that has not started would still show its footprint (extrusions ignore alpha): the filter
      // on the start time keeps it out until it rises
      map.addLayer({ id: this.id, type: 'fill-extrusion', source: this.id, filter: ['<', ['get', '_t'], -1e9], paint: { 'fill-extrusion-color': color, 'fill-extrusion-height': ['*', ['get', '_h'], st('g')], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': o.opacity ?? 1, 'fill-extrusion-vertical-gradient': true } }, before);
    }
    this._state = new Array(this.features.length).fill('');
    this._cut = null; this._op = null;
  }
  update(t, map) {
    const out = this.end === null ? 1 : 1 - getEase('inOutCubic')(prog(t, this.end, this.outDur));
    const e = this.easeIn;
    for (let i = 0; i < this.features.length; i++) {
      const age = t - this.features[i].properties._t, p = prog(age, 0, this._rise);
      // columns: a clean rise with a long soft landing, lit while they grow; flat cells: fade in with a brief lift
      const h = p <= 0 ? 0 : (1 - smooth(p)) * (this.flat ? 0.45 : 0.5);
      const s = this.flat ? { a: +(e(p) * out).toFixed(4), h: +h.toFixed(3) } : { g: +e(p).toFixed(4), h: +h.toFixed(3) };
      const sig = this.flat ? s.a + ',' + s.h : s.g + ',' + s.h;
      if (this._state[i] === sig) continue;
      this._state[i] = sig;
      map.setFeatureState({ source: this.id, id: i }, s);
    }
    if (this.flat) return;
    // the filter (a re-bucket of the source, ~20 ms) moves at 15 Hz: it lets in the columns that start
    // before the next tick, so a column shows its flat footprint for at most one frame before it rises
    const tick = Math.ceil(t * 15 - 1e-9) / 15;
    let cut = -1e9;
    for (const f of this.features) { const ft = f.properties._t; if (ft < tick && ft > cut) cut = ft; }
    if (cut !== this._cut) { map.setFilter(this.id, ['<=', ['get', '_t'], cut]); this._cut = cut; }
    const op = +((o0) => o0 * (out > 0.001 ? clamp(out * 3) : 0))(this.o.opacity ?? 1).toFixed(3);
    if (op !== this._op) { map.setPaintProperty(this.id, 'fill-extrusion-opacity', op); this._op = op; }
  }
}
