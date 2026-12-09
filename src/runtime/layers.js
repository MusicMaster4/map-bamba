// Map-space elements: they live inside the map (drape on terrain/globe, sit under labels).
import { ease as getEase, prog, clamp, check } from './ease.js';
import { PathMetric, unwrap, toFC, bbox, greatCircle, bow, circle, haversine, centroid, rewind } from './geo.js';
import { rgba, mix, luminance, parse } from './color.js';

const SLOT = { low: '@low', mid: '@mid', top: '@top', over: undefined };
const slotId = (s) => { if (!(s in SLOT)) throw new Error(`Unknown slot "${s}". Valid: low (under water & roads), mid (over roads), top (under labels), over (above everything)`); return SLOT[s]; };

/** Shared fade timing: appears at `at` over `dur`, leaves at `end` over `outDur`. */
export class Timed {
  constructor(scene, o, defaults = {}) {
    this.scene = scene;
    this.at = o.at ?? defaults.at ?? scene.t;
    this.dur = o.dur ?? defaults.dur ?? 0.8;
    this.end = o.end ?? null;
    this.outDur = o.outDur ?? 0.6;
    this.easeIn = getEase(o.ease || defaults.ease || 'outCubic');
  }
  /** 0..1 presence (eased in × eased out). */
  vis(t) {
    let v = this.easeIn(prog(t, this.at, this.dur));
    if (this.end !== null) v *= 1 - getEase('inOutCubic')(prog(t, this.end, this.outDur));
    return v;
  }
  /** Change when it leaves. */
  out(o = {}) { this.end = typeof o === 'number' ? o : o.at ?? this.scene.t; if (o.dur) this.outDur = o.dur; return this; }
}

function partsOf(g) {
  if (g && g.parts && g.metric) return g.parts.map((p) => p.coords);
  if (Array.isArray(g)) return typeof g[0][0] === 'number' ? [g] : typeof g[0][0][0] === 'number' ? g : g.flatMap(partsOf);
  if (g.type === 'Feature') return partsOf(g.geometry);
  if (g.type === 'FeatureCollection') return g.features.flatMap(partsOf);
  if (g.type === 'LineString') return [g.coordinates];
  if (g.type === 'MultiLineString') return g.coordinates;
  if (g.type === 'Polygon') return g.coordinates;
  if (g.type === 'MultiPolygon') return g.coordinates.flat();
  throw new Error('line: unsupported geometry ' + (g.type || typeof g));
}

/** line-gradient that shows `color` only between line-progress a..b. */
// Always a `step` expression: switching a layer between `step` and `interpolate` changes the gradient
// texture's size, and tiles that keep the old texture then show a stale, half-drawn line.
function ramp(color, a, b) {
  const T = 'rgba(0,0,0,0)', lp = ['line-progress'];
  if (b - a <= 1e-7) return ['step', lp, T, 0.5, T];
  if (a <= 0 && b >= 1) return ['step', lp, color, 0.5, color];
  if (a <= 0) return ['step', lp, color, b, T];
  return ['step', lp, T, a, color, ...(b < 1 ? [b, T] : [])];
}

// ---- smooth gradients along a line ----
// MapLibre samples an `interpolate` line-gradient into only 256 texels (the head would crawl in steps on long
// lines), but a `step` gradient gets a texture sized to the line. So soft ramps are written as fine steps.
const TRANSPARENT = 'rgba(0,0,0,0)';
const rgb = (c) => { const p = parse(c); return [p[0], p[1], p[2], p[3] ?? 1]; };
const mix3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, (a[3] ?? 1) + ((b[3] ?? 1) - (a[3] ?? 1)) * k];
const css = (c, alpha = 1) => { const a = clamp((c[3] ?? 1) * alpha); return a < 0.002 ? TRANSPARENT : `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${+a.toFixed(3)})`; };
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
/**
 * Step gradient from a colour profile: shows fn(x) (→ css colour) between line-progress a..b, sampled
 * at the positions in `xs` (each step takes the colour at its middle). Transparent outside a..b.
 */
function stepGradient(fn, a, b, xs) {
  const lp = ['line-progress'];
  if (b - a <= 1e-7) return ['step', lp, TRANSPARENT, 0.5, TRANSPARENT];
  const pts = [];
  for (const x of [a, ...xs.filter((x) => x > a && x < b).sort((p, q) => p - q), b]) if (!pts.length || x - pts[pts.length - 1] > 1e-7) pts.push(x);
  if (pts.length < 2) return ['step', lp, TRANSPARENT, 0.5, TRANSPARENT];
  const out = ['step', lp, TRANSPARENT];
  let last = TRANSPARENT, lastX = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const x = pts[i], c = fn((x + pts[i + 1]) / 2);
    if (x <= 1e-7) { out[2] = c; last = c; continue; }
    if (c === last) continue;
    out.push(x, c); last = c; lastX = x;
  }
  if (b < 1 - 1e-7 && last !== TRANSPARENT && b > lastX) out.push(b, TRANSPARENT);
  return out.length > 3 ? out : ['step', lp, out[2], 0.5, out[2]];
}
const grid = (a, b, n) => { const o = []; if (b > a) for (let i = 0; i <= n; i++) o.push(a + ((b - a) * i) / n); return o; };

/** A path on the map that can draw itself. */
export class LineEl extends Timed {
  constructor(scene, geom, o = {}) {
    check(o, ['color', 'width', 'opacity', 'glow', 'glowColor', 'casing', 'dash', 'slot', 'core', 'head', 'trail', 'heat'], 's.line()');
    super(scene, o, { dur: 0.01 });
    this.o = { color: scene.theme.accent, width: 5, opacity: 1, glow: 0, dash: null, slot: 'top', heat: 1, ...o };
    this.o.casing ??= !this.o.dash && this.o.width >= 3; // a dark casing under thin or dashed lines just muddies them
    this.parts = partsOf(geom).filter((c) => c.length > 1).map((c) => new PathMetric(c));
    if (!this.parts.length) throw new Error('line: geometry has no segments');
    this.metric = this.parts[0];
    this.coords = this.parts.flatMap((p) => p.coords);
    this.km = this.parts.reduce((a, p) => a + p.km, 0);
    this.tracks = [];
    this.flows = [];
    this.hasDraw = false;
    this.id = scene.uid('line');
    // A single path reveals itself with a colour ramp along the line (a paint change: instant).
    // Multi-part lines re-send their geometry instead, which costs a worker round trip.
    this.sync = this.parts.length === 1;
    // colour: one colour, or several spread along the line ([start, …, end]), or a function of the fraction 0..1
    const c = this.o.color;
    if (Array.isArray(c) || typeof c === 'function') {
      if (!this.sync) throw new Error('s.line(): a colour gradient (color: [a, b, …] or a function) needs a single continuous path');
      const f = typeof c === 'function' ? c : (x) => { const k = x * (c.length - 1), i = Math.min(c.length - 2, Math.floor(k)); return c.length === 1 ? c[0] : mix(c[i], c[i + 1], k - i); };
      const n = typeof c === 'function' ? 48 : Math.max(2, (c.length - 1) * 16);
      this._stops = grid(0, 1, n).map((x) => [this.metric.mercFraction(x), rgb(f(x))]);
      this.o.color = f(0.5); // single-colour stand-in (head light, legends)
    } else this._stops = null;
    this._rgb = rgb(this.o.color);
    const tr = this.o.trail;
    if (tr != null && tr !== false) {
      const T = typeof tr === 'number' ? { dur: tr } : tr;
      if (typeof T !== 'object' || !(T.dur > 0)) throw new Error('s.line(): trail is seconds of glowing wake behind the head (e.g. trail: 1.5) or { dur, keep } (keep = 0..1 opacity left on the path)');
      check(T, ['dur', 'keep'], 's.line() trail', false);
      if (!this.sync) throw new Error('s.line(): trail needs a single continuous path (not a multi-part geometry)');
      this.trail = { dur: T.dur, keep: clamp(T.keep ?? 0) };
    } else this.trail = null;
  }
  /** Colour of the line itself at map-plane fraction x (rgb array). */
  _base(x) {
    const s = this._stops;
    if (!s) return this._rgb;
    let lo = 0, hi = s.length - 1;
    if (x <= s[0][0]) return s[0][1];
    if (x >= s[hi][0]) return s[hi][1];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m][0] <= x) lo = m; else hi = m; }
    return mix3(s[lo][1], s[hi][1], (x - s[lo][0]) / (s[hi][0] - s[lo][0] || 1));
  }
  /**
   * Light pulses travelling along the drawn line (traffic, shipping, pipelines):
   * o = { at, end, count: 4, dur: 3 (s to cross the line), length: 0.5 (of the gap), color, reverse }.
   */
  flow(o = {}) {
    check(o, ['at', 'end', 'count', 'dur', 'length', 'color', 'reverse', 'opacity', 'dim'], 'line.flow()', false);
    if (!this.sync) throw new Error('line.flow() needs a single continuous path (not a multi-part geometry)');
    const count = o.count ?? 4;
    if (!(count >= 1)) throw new Error('line.flow(): count must be ≥ 1');
    this.flows.push({ at: o.at ?? this.scene.t, end: o.end ?? null, count: Math.round(count), dur: o.dur ?? 3, len: clamp(o.length ?? 0.5, 0.02, 1), color: o.color ? rgb(o.color) : null, reverse: !!o.reverse, opacity: o.opacity ?? 1, dim: clamp(o.dim ?? 0.45) });
    return this;
  }
  /** Draw the line from its start: o = { at, dur, ease, to: 0..1 }. Call again to continue from where it stopped. */
  draw(o = {}) {
    check(o, ['at', 'dur', 'ease', 'to'], 'line.draw()', false);
    this.tracks.push({ k: 'head', at: o.at ?? this.scene.t, dur: o.dur ?? 3, ease: getEase(o.ease || 'inOutSine'), to: o.to ?? 1 });
    this.hasDraw = true;
    return this;
  }
  /** Retract the line from its start (the tail chases the head): o = { at, dur, ease, to }. */
  erase(o = {}) { check(o, ['at', 'dur', 'ease', 'to'], 'line.erase()', false); this.tracks.push({ k: 'tail', at: o.at ?? this.scene.t, dur: o.dur ?? 2, ease: getEase(o.ease || 'inOutSine'), to: o.to ?? 1 }); return this; }
  drawSpan() { const d = this.tracks.filter((x) => x.k === 'head'); return d.length ? { at: d[0].at, dur: d[d.length - 1].at + d[d.length - 1].dur - d[0].at } : null; }
  /** [tail, head] fractions visible at time t. */
  range(t) {
    let head = this.hasDraw ? 0 : 1, tail = 0;
    for (const k of ['head', 'tail']) {
      let v = k === 'head' ? head : 0;
      for (const tr of this.tracks.filter((x) => x.k === k).sort((a, b) => a.at - b.at)) {
        if (t < tr.at) break;
        v = v + (tr.to - v) * tr.ease(prog(t, tr.at, tr.dur));
        if (t < tr.at + tr.dur) break;
      }
      if (k === 'head') head = v; else tail = v;
    }
    return [Math.min(tail, head), head];
  }
  /** Distance in km from the start of the line to the point on it nearest to [lng, lat]. */
  kmAt(lnglat) { return this.metric.fractionOf(lnglat) * this.metric.km; }
  /**
   * The time (seconds) at which the drawing head reaches a place: pass [lng, lat] (snapped to the line)
   * or a fraction 0..1. Use it to time pins/labels to the line: s.pin(p, 'Burgos', { at: line.timeAt(p) }).
   */
  timeAt(target) {
    const f = typeof target === 'number' ? target : this.metric.fractionOf(target);
    const span = this.drawSpan();
    if (!span) return this.at;
    let lo = span.at, hi = span.at + span.dur;
    if (this.range(hi)[1] < f) return hi;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (this.range(mid)[1] >= f) hi = mid; else lo = mid; }
    return +hi.toFixed(3);
  }
  /** Overlay part: keeps the tip on the head while the line draws. */
  dom(t) {
    if (!this.headEl) return;
    const [a, b] = this.range(t);
    const v = clamp((t - this._d0) / 0.25) * (1 - clamp((t - this._d1) / 0.5)) * this.vis(t) * (b > a ? 1 : 0);
    const pt = v > 0.001 ? this.scene.project(this.metric.at(b)) : null;
    if (!pt || !pt.visible) { this.headEl.style.display = 'none'; return; }
    const st = this.headEl.style;
    st.display = '';
    st.opacity = (v * (pt.fade ?? 1)).toFixed(4);
    const c = this._stops ? this._base(this.metric.mercFraction(b)) : this._rgb;
    // the stroke's freshest stretch runs hot (update()); the tip glows with it while the head is moving
    const k = this.heat * clamp((b - this.range(t - 0.45)[1]) * 400);
    const key = c.join() + ':' + k.toFixed(3);
    if (key !== this._headKey) {
      this._headKey = key;
      const white = [255, 255, 255, 1];
      if (this._stops) st.setProperty('--c', css(c));
      st.setProperty('--hc', css(mix3(c, white, 0.9 * k)));
      st.setProperty('--hr', css(mix3(c, white, 0.5 * k)));
      st.setProperty('--hg', css(mix3(c, white, 0.35 * k)));
    }
    st.transform = `translate(${pt.x.toFixed(2)}px, ${pt.y.toFixed(2)}px)`;
  }
  /** Fraction drawn at time t (0..1). */
  progress(t) { return this.range(t)[1]; }
  /** [lng, lat] of the drawing head at time t. */
  headAt(t) { return this.metric.at(this.range(t)[1]); }
  _data(a, b) {
    const lines = b - a <= 1e-9 ? [] : this.parts.map((p) => (a <= 0 && b >= 1 ? p.coords : p.slice(a, b))).filter((c) => c.length > 1);
    return { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } };
  }
  mount(map) {
    const o = this.o, th = this.scene.theme, W = o.width;
    map.addSource(this.id, { type: 'geojson', data: this._data(0, this.sync || !this.hasDraw ? 1 : 0), tolerance: 0.2, buffer: 64, lineMetrics: this.sync });
    const before = slotId(o.slot);
    const round = { 'line-cap': 'round', 'line-join': 'round' };
    // light adds up on dark maps (overlapping glows brighten instead of veiling each other)
    const light = th.dark ? { 'line-layer-blend': 'plus-lighter' } : {};
    this.layers = [];
    this.flowLayers = [];
    const g = o.glow === true ? 1 : +o.glow || 0;
    this.heat = this.hasDraw && this.sync ? clamp(o.heat === true ? 1 : +o.heat || 0) : 0;
    const white = [255, 255, 255, 1];
    const add = (suffix, paint, base, tint, layout = round, list = this.layers) => {
      const id = this.id + suffix;
      if (this.sync) { delete paint['line-color']; paint['line-gradient'] = ramp(TRANSPARENT, 0, 0); }
      else paint['line-color'] = css(tint(this._rgb, 0, 1));
      map.addLayer({ id, type: 'line', source: this.id, layout, paint: { ...paint, 'line-opacity': 0 } }, before);
      list.push({ id, base, tint });
    };
    if (g) {
      // two-stage glow: a wide soft halo plus a tight bloom hugging the stroke; both flare at the drawing tip
      const gc = o.glowColor ? rgb(o.glowColor) : null, H = this.heat;
      const glowTint = (k) => (c, h, m) => [...(gc || c).slice(0, 3), (k + (1 - k) * h) * m];
      add('-glow', { 'line-width': W * 7, 'line-blur': W * 6.5, ...light }, (th.dark ? 0.4 : 0.3) * g, glowTint(1 - 0.4 * H));
      add('-bloom', { 'line-width': W * 2.6, 'line-blur': W * 2, ...light }, (th.dark ? 0.32 : 0.22) * g, glowTint(1 - 0.45 * H));
    }
    if (o.casing) { const cc = rgb(typeof o.casing === 'string' ? o.casing : th.dark ? '#0d0d0d' : th.bg); add('-case', { 'line-width': W + 3.5 }, th.dark ? 0.6 : 0.85, (c, h, m) => [...cc.slice(0, 3), m]); }
    add('', { 'line-width': W, ...(o.dash ? { 'line-dasharray': o.dash } : {}) }, o.opacity, (c, h, m) => { const k = mix3(c, white, 0.5 * h * this.heat); k[3] = m; return k; }, { 'line-cap': o.dash ? 'butt' : 'round', 'line-join': 'round' });
    // a lighter filament down the middle gives the stroke some volume
    if ((o.core ?? (!o.dash && W >= 4)) && this.sync) add('-core', { 'line-width': Math.max(1, W * 0.3) }, 0.7 * o.opacity, (c, h, m) => { const k = mix3(c, white, 0.5 + 0.4 * h * this.heat); k[3] = m; return k; });
    // pulses of light running along the line
    if (this.flows.length) {
      const fc = (c) => mix3(c, white, 0.6);
      add('-flowglow', { 'line-width': W * 4.5, 'line-blur': W * 3.8, ...light }, 0.9 * (g || 0.6), (c, h, m) => [...fc(c).slice(0, 3), m], round, this.flowLayers);
      add('-flow', { 'line-width': W * 1.25, ...light }, 1, (c, h, m) => [...fc(c).slice(0, 3), m], round, this.flowLayers);
    }
    // the drawing tip: a round cap plus a soft light, in the overlay
    if (this.hasDraw && o.head !== false) {
      const u = this.scene.overlay.u, el = (this.headEl = document.createElement('div'));
      el.className = 'g-head';
      el.style.setProperty('--c', o.color);
      el.style.setProperty('--w', W * u + 'px');
      el.innerHTML = (o.glow ? '<i class="g-head-glow"></i>' : '') + '<i class="g-head-dot"></i>';
      this.scene.overlay.geo.appendChild(el);
      const d = this.drawSpan();
      this._d0 = d.at; this._d1 = d.at + d.dur;
    }
    this._last = null;
    this._flowKey = null;
  }
  update(t, map) {
    const [a, b] = this.range(t);
    const v = this.vis(t);
    if (!this.sync) {
      const key = a.toFixed(6) + ':' + b.toFixed(6);
      if (key !== this._last) { map.getSource(this.id).setData(this._data(a, b)); this._last = key; }
    } else {
      const M = (f) => this.metric.mercFraction(f);
      let ma = M(a), mb = M(b);
      // the freshly drawn stretch (the last ~0.45 s of travel) runs hot and cools behind the head
      const h0 = this.heat ? Math.min(mb, M(this.range(t - 0.45)[1])) : mb;
      // trail: a comet, the line fades out behind the head over `trail.dur` seconds of travel
      const tl = this.trail ? Math.min(mb, M(this.range(t - this.trail.dur)[1])) : null;
      if (tl !== null && !this.trail.keep) ma = Math.max(ma, tl);
      const key = [ma, mb, h0, tl ?? -1].map((x) => x.toFixed(6)).join(':');
      if (key !== this._last) {
        const xs = [...(this._stops ? grid(ma, mb, 64) : []), ...grid(h0, mb, 28), ...(tl !== null ? grid(tl, mb, 44) : [])];
        const keep = this.trail?.keep ?? 1;
        for (const l of this.layers) {
          const fn = (x) => {
            const h = mb > h0 ? smooth((x - h0) / (mb - h0)) ** 1.6 : 0;
            const m = tl === null ? 1 : x <= tl ? keep : keep + (1 - keep) * ((x - tl) / (mb - tl || 1)) ** 1.5;
            return css(l.tint(this._base(x), h, m));
          };
          map.setPaintProperty(l.id, 'line-gradient', stepGradient(fn, ma, mb, xs));
        }
        this._last = key;
      }
      if (this.flowLayers.length) this._flow(t, map, ma, mb, v);
    }
    // while light flows, the path itself steps back so the pulses carry the eye
    let dim = 1;
    for (const f of this.flows) dim = Math.min(dim, 1 - (1 - f.dim) * clamp((t - f.at) / 0.8) * (f.end === null ? 1 : 1 - clamp((t - f.end) / 0.8)));
    for (const l of this.layers) map.setPaintProperty(l.id, 'line-opacity', +(l.base * v * dim).toFixed(4));
  }
  _flow(t, map, ma, mb, v) {
    // every active flow contributes comet-shaped pulses (bright head, fading tail) inside the drawn part
    const pulses = [];
    for (const f of this.flows) {
      const fv = clamp((t - f.at) / 0.6) * (f.end === null ? 1 : 1 - clamp((t - f.end) / 0.6)) * f.opacity;
      if (fv <= 0.001) continue;
      const gap = 1 / f.count, len = gap * f.len, ph = (((t - f.at) / f.dur) % 1 + 1) % 1;
      for (let k = 0; k < f.count; k++) {
        const h = (ph + k * gap) % 1;
        for (const hh of [h, h + 1]) if (hh - len < 1 && hh > 0) pulses.push({ h: f.reverse ? 1 - hh : hh, len, rev: f.reverse, v: fv, c: f.color });
      }
    }
    const key = pulses.length ? pulses.map((p) => p.h.toFixed(5) + p.v.toFixed(3)).join() + ma.toFixed(5) + mb.toFixed(5) : 'none';
    if (key === this._flowKey) return;
    this._flowKey = key;
    const xs = [];
    for (const p of pulses) {
      const n = p.len * 0.18; // nose = the front 18% (finely sampled)
      const [a0, a1, b0, b1] = p.rev ? [p.h, p.h + n, p.h + n, p.h + p.len] : [p.h - n, p.h, p.h - p.len, p.h - n];
      xs.push(...grid(Math.max(ma, a0), Math.min(mb, a1), 8), ...grid(Math.max(ma, b0), Math.min(mb, b1), 18));
    }
    for (const l of this.flowLayers) {
      const fn = (x) => {
        let s = 0, c = null;
        for (const p of pulses) {
          const d = p.rev ? x - p.h : p.h - x;
          if (d < 0 || d > p.len) continue;
          const k = (1 - d / p.len) ** 1.6 * smooth(d / (p.len * 0.18)) ** 0.6 * p.v; // soft nose, long fading tail
          if (k > s) { s = k; c = p.c; }
        }
        return s > 0 ? css(l.tint(c || this._base(x), 0, s)) : TRANSPARENT;
      };
      map.setPaintProperty(l.id, 'line-gradient', pulses.length ? stepGradient(fn, ma, mb, xs) : ramp(TRANSPARENT, 0, 0));
      map.setPaintProperty(l.id, 'line-opacity', +(l.base * v).toFixed(4));
    }
  }
}

/**
 * Many origin → destination flows (trade, flights, migration), each drawn as a curved line with a stagger.
 * pairs: [[from, to], …] or [{ from, to, …data }]; color/width/opacity/at/dur may be functions (d, i) => value.
 */
export class ArcsEl extends Timed {
  constructor(scene, pairs, o = {}) {
    check(o, ['color', 'width', 'opacity', 'glow', 'stagger', 'curve', 'trail', 'head', 'heat', 'ends', 'slot', 'casing'], 's.arcs()');
    if (!Array.isArray(pairs) || !pairs.length) throw new Error('s.arcs(pairs): pass [[from, to], …] or [{ from, to, … }] with [lng, lat] ends');
    super(scene, o, { dur: 1.6 });
    const globe = !!scene.cfg.globe;
    this.o = { color: scene.theme.accent, width: 2, opacity: 1, glow: 0.7, stagger: 0.12, curve: globe ? 'great' : 0.22, ends: true, slot: 'top', ...o };
    const fn = (v) => (typeof v === 'function' ? v : () => v);
    const [col, wid, opa, atf, durf] = [fn(this.o.color), fn(this.o.width), fn(this.o.opacity), fn(o.at ?? this.at), fn(o.dur ?? 1.6)];
    const curve = this.o.curve;
    if (curve !== 'great' && typeof curve !== 'number') throw new Error(`s.arcs(): curve must be 'great' (great circle) or a number (bend, e.g. 0.22; 0 = straight). Got ${JSON.stringify(curve)}`);
    const head = this.o.head ?? pairs.length <= 24;
    this.items = pairs.map((p, i) => {
      const d = Array.isArray(p) ? { from: p[0], to: p[1] } : p;
      const ok = (c) => Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number';
      if (!ok(d.from) || !ok(d.to)) throw new Error(`s.arcs(): pair ${i} needs from/to as [lng, lat]`);
      const path = curve === 'great' ? greatCircle(d.from, d.to, 96) : curve === 0 ? [d.from, d.to] : bow(d.from, d.to, curve, 72);
      const line = new LineEl(scene, path, {
        color: col(d, i), width: wid(d, i), opacity: opa(d, i), glow: this.o.glow, casing: this.o.casing ?? false, core: false,
        head, slot: this.o.slot, ...(this.o.trail != null ? { trail: this.o.trail } : {}), ...(this.o.heat != null ? { heat: this.o.heat } : {}),
        at: atf(d, i) + i * this.o.stagger, end: this.end ?? undefined, outDur: this.outDur,
      });
      const at = atf(d, i) + i * this.o.stagger, dur = durf(d, i);
      line.draw({ at, dur, ease: o.ease || 'inOutSine' });
      return { d, line, at, dur };
    });
    this.lines = this.items.map((x) => x.line);
    this.at = Math.min(...this.items.map((x) => x.at));
    this.dur = Math.max(...this.items.map((x) => x.at + x.dur)) - this.at;
    // the ends: a quiet dot where each flow leaves, a ring that pops where it lands
    if (this.o.ends) {
      const seen = new Map(), add = (c, t, k, color) => { const key = c[0].toFixed(4) + ',' + c[1].toFixed(4); const s = seen.get(key); if (!s || t < s.t) seen.set(key, { lng: c[0], lat: c[1], t, k, color }); };
      for (const x of this.items) { add(x.d.from, x.at, 'from', x.line.o.color); add(x.d.to, x.at + x.dur, 'to', x.line.o.color); }
      const pts = [...seen.values()];
      this.points = new PointsEl(scene, pts, { at: (q) => q.t, size: (q) => (q.k === 'to' ? 3.4 : 2.4), color: (q) => q.color, pulse: 1.2, glow: 0.6, stroke: true, slot: this.o.slot, ...(this.end != null ? { end: this.end, outDur: this.outDur } : {}) });
    }
  }
  drawSpan() { return { at: this.at, dur: this.dur }; }
  /** Head of the flow that most recently started drawing at time t. */
  headAt(t) { let best = this.items[0]; for (const x of this.items) if (x.at <= t && x.at >= best.at) best = x; return best.line.headAt(t); }
  progress(t) { return clamp((t - this.at) / (this.dur || 1)); }
  out(o = {}) { super.out(o); for (const l of this.lines) l.out({ at: this.end, dur: this.outDur }); if (this.points) this.points.out({ at: this.end, dur: this.outDur }); return this; }
  mount(map) { for (const l of this.lines) l.mount(map); this.points?.mount(map); }
  update(t, map) { for (const l of this.lines) l.update(t, map); this.points?.update(t, map); }
  dom(t) { for (const l of this.lines) l.dom(t); }
}

/** Filled region (country, neighbourhood, front line…). Data can be swapped over time with frames(). */
export class AreaEl extends Timed {
  constructor(scene, geom, o = {}) {
    check(o, ['color', 'fill', 'stroke', 'strokeWidth', 'strokeOpacity', 'hatch', 'glow', 'dash', 'slot', 'in', 'inner'], 's.area()');
    if (o.in && !['draw', 'fade'].includes(o.in)) throw new Error(`Unknown area "in" preset "${o.in}". Valid: draw, fade`);
    super(scene, o, { dur: o.in === 'fade' ? 1 : 1.5 });
    this.o = { color: scene.theme.accent, fill: 0.28, stroke: true, strokeWidth: 1.6, hatch: false, glow: 0, slot: 'low', ...o };
    this.data = rewind(toFC(geom));
    this.keyframes = null;
    this.flashes = [];
    this.id = scene.uid('area');
  }
  /** Time-varying geometry: frames = [{ at: seconds, data: geojson }, …] (sorted by `at`). */
  frames(frames) { this.keyframes = frames.map((f) => ({ at: f.at, data: rewind(toFC(f.data)) })).sort((a, b) => a.at - b.at); return this; }
  /** A brief flare of the whole area (to point at it while it is already on screen): { at, dur: 1.4, strength: 1 }. */
  flash(o = {}) {
    if (typeof o === 'number') o = { at: o };
    check(o, ['at', 'dur', 'strength'], 'area.flash()', false);
    this.flashes.push({ at: o.at ?? this.scene.t, dur: o.dur ?? 1.4, k: o.strength ?? 1 });
    return this;
  }
  /** 0..1(+) extra light at time t: the settle after the reveal plus any flash(). */
  _bump(t) {
    const hump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x ** 0.6) ** 2); // fast rise, long soft fall
    let b = 0.55 * hump((t - (this.at + 0.45 * this.dur)) / (0.9 * this.dur + 0.5));
    for (const f of this.flashes) b += f.k * hump((t - f.at) / f.dur);
    return b;
  }
  mount(map) {
    const o = this.o, th = this.scene.theme, before = slotId(o.slot);
    map.addSource(this.id, { type: 'geojson', data: this.keyframes ? this.keyframes[0].data : this.data, tolerance: 0.25 });
    this.layers = [];
    const add = (suffix, type, paint, prop, base, kind = 'fill') => { const id = this.id + suffix; map.addLayer({ id, type, source: this.id, layout: {}, paint: { ...paint, [prop]: 0 } }, before); this.layers.push({ id, prop, base, kind }); };
    if (o.fill) add('-fill', 'fill', { 'fill-color': o.color, 'fill-antialias': true }, 'fill-opacity', o.fill);
    if (o.hatch) {
      const h = typeof o.hatch === 'object' ? o.hatch : {};
      const img = this.id + '-hatch';
      map.addImage(img, hatchImage(h.color || o.color, h.spacing ?? 9, h.width ?? 1.6), { pixelRatio: 2 });
      add('-hatch', 'fill', { 'fill-pattern': img }, 'fill-opacity', h.opacity ?? 0.55);
    }
    const sc = o.stroke === true ? o.color : o.stroke;
    // 'draw': the outline is traced as lines (revealed with a colour ramp), the fill follows
    const rings = [];
    for (const f of this.data.features) { const g = f.geometry; if (g.type === 'Polygon') rings.push(...g.coordinates); else if (g.type === 'MultiPolygon') for (const p of g.coordinates) rings.push(...p); }
    const points = rings.reduce((n, r) => n + r.length, 0);
    this.drawIn = !!sc && !o.dash && !this.keyframes && rings.length > 0 && (o.in ? o.in === 'draw' : points < 60000);
    const src = this.drawIn ? this.id + '-ring' : this.id;
    if (this.drawIn) map.addSource(src, { type: 'geojson', lineMetrics: true, tolerance: 0.25, data: { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: rings } } });
    const light = th.dark ? { 'line-layer-blend': 'plus-lighter' } : {};
    const stroke = (suffix, paint, base, kind) => {
      const id = this.id + suffix, color = paint['line-color'];
      if (this.drawIn) { delete paint['line-color']; paint['line-gradient'] = ramp(color, 0, 0); }
      map.addLayer({ id, type: 'line', source: src, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { ...paint, 'line-opacity': 0 } }, before);
      this.layers.push({ id, prop: 'line-opacity', base, color, rgb: rgb(color), stroke: true, kind });
    };
    // inner light: two soft bands just inside the outline, brightest at the edge. They follow a strongly
    // simplified copy of the shape (an offset line on a jagged coast would grow spikes).
    // Default: on for dark themes, except time-varying shapes (it would double the per-keyframe upload).
    const inner = o.inner === true ? 1 : o.inner === false ? 0 : o.inner != null ? +o.inner : th.dark && !this.keyframes ? 1 : 0;
    this.innerSrc = null;
    if (inner && o.fill) {
      const k = inner * clamp(0.35 + o.fill * 1.1, 0, 0.9), isrc = (this.innerSrc = this.id + '-in');
      map.addSource(isrc, { type: 'geojson', data: this.keyframes ? this.keyframes[0].data : this.data, tolerance: 3 });
      for (const [sfx, w, b] of [['-inner2', 24, 0.2], ['-inner1', 7, 0.3]]) {
        const id = this.id + sfx;
        map.addLayer({ id, type: 'line', source: isrc, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': o.color, 'line-width': w, 'line-offset': w / 2, 'line-blur': w * 0.85, 'line-opacity': 0, ...light } }, before);
        this.layers.push({ id, prop: 'line-opacity', base: b * k, kind: 'inner' });
      }
    }
    if (o.glow && sc) stroke('-glow', { 'line-color': sc, 'line-width': o.strokeWidth * 7, 'line-blur': o.strokeWidth * 6, ...light }, (th.dark ? 0.34 : 0.4) * (o.glow === true ? 1 : o.glow), 'glow');
    if (sc) stroke('-line', { 'line-color': sc, 'line-width': o.strokeWidth, ...(o.dash ? { 'line-dasharray': o.dash } : {}) }, o.strokeOpacity ?? 0.95, 'line');
    this._cur = 0;
  }
  update(t, map) {
    if (this.keyframes) {
      let i = 0;
      for (let j = 0; j < this.keyframes.length; j++) if (this.keyframes[j].at <= t) i = j;
      if (i !== this._cur) { map.getSource(this.id).setData(this.keyframes[i].data); if (this.innerSrc) map.getSource(this.innerSrc).setData(this.keyframes[i].data); this._cur = i; }
    }
    const bump = this._bump(t);
    // how much each kind of layer brightens with the bump
    const lift = { fill: 0.45, line: 0, glow: 0.9, inner: 1.3 };
    if (!this.drawIn) {
      const v = this.vis(t);
      for (const l of this.layers) map.setPaintProperty(l.id, l.prop, +clamp(l.base * v * (1 + lift[l.kind] * bump)).toFixed(4));
      return;
    }
    const p = prog(t, this.at, this.dur), out = this.end === null ? 1 : 1 - getEase('inOutCubic')(prog(t, this.end, this.outDur));
    const traced = getEase('inOutCubic')(clamp(p / 0.72)), filled = getEase('outCubic')(clamp((p - 0.38) / 0.62));
    // the tracing pen runs hot: the newest stretch of outline is brighter, and cools once the shape closes
    const heat = 1 - smooth((p - 0.62) / 0.3), h0 = Math.max(0, traced - 0.12);
    const key = traced.toFixed(4) + ':' + heat.toFixed(3);
    const white = [255, 255, 255, 1];
    for (const l of this.layers) {
      if (l.stroke && key !== this._traced) {
        const fn = (x) => { const h = heat * smooth((x - h0) / (traced - h0 || 1)); const c = mix3(l.rgb, white, (l.kind === 'line' ? 0.6 : 0.3) * h); c[3] = l.kind === 'line' ? 1 : 1 - 0.4 * (1 - h) * heat; return css(c); };
        map.setPaintProperty(l.id, 'line-gradient', traced >= 1 - 1e-6 && heat <= 1e-3 ? ramp(css(l.rgb), 0, 1) : stepGradient(fn, 0, traced, grid(h0, traced, 24)));
      }
      const appear = l.stroke ? (p > 0 ? 1 : 0) : filled;
      map.setPaintProperty(l.id, l.prop, +clamp(l.base * out * appear * (1 + lift[l.kind] * bump)).toFixed(4));
    }
    this._traced = key;
  }
}

function hatchImage(color, spacing, width) {
  const s = Math.round(spacing * 2) * 2; // 2x pixel ratio, even size for seamless tiling
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  x.strokeStyle = color;
  x.lineWidth = width * 2;
  x.lineCap = 'square';
  for (const off of [-s, 0, s]) { x.beginPath(); x.moveTo(off - 2, s + 2); x.lineTo(off + s + 2, -2); x.stroke(); }
  const d = x.getImageData(0, 0, s, s);
  return { width: s, height: s, data: new Uint8Array(d.data.buffer) };
}

/**
 * Many points (cities, cafés, earthquakes…) as map circles that pop in over time.
 * items: [[lng,lat], …] | [{lng, lat, …}] | GeoJSON points.
 * o: { color, size, at, stagger, pulse, label, opacity, stroke } — color/size/at/label may be functions (item, index) => value.
 */
export class PointsEl extends Timed {
  constructor(scene, items, o = {}) {
    check(o, ['color', 'size', 'opacity', 'stagger', 'pulse', 'glow', 'label', 'labelSize', 'labelMinZoom', 'labelColor', 'stroke', 'blur', 'slot', 'flash', 'decay'], 's.points()');
    if (o.decay != null && o.decay !== false && !(o.decay > 0) && typeof o.decay !== 'object') throw new Error('s.points(): decay is seconds for a point to dim after landing (e.g. decay: 3) or { dur, to } (to = resting opacity, default 0.35)');
    super(scene, o, { dur: 0.5, ease: 'linear' });
    this.o = { color: scene.theme.accent, size: 5, opacity: 0.95, stagger: 0, pulse: false, label: null, slot: 'top', stroke: true, blur: 0, labelSize: 13, ...o };
    const list = items.type === 'FeatureCollection' ? items.features : items;
    const fn = (v) => (typeof v === 'function' ? v : () => v);
    const [col, siz, lab, atf] = [fn(this.o.color), fn(this.o.size), fn(this.o.label), fn(o.at ?? this.at)];
    const pf = fn(this.o.pulse), pls = (d, i) => { const v = pf(d, i); return v === true ? 1.4 : v > 0 ? +v : 0; }; // ring duration per point (0 = none)
    this.features = list.map((it, i) => {
      const d = it.type === 'Feature' ? { ...it.properties, lng: it.geometry.coordinates[0], lat: it.geometry.coordinates[1] } : Array.isArray(it) ? { lng: it[0], lat: it[1], name: it.name } : it;
      if (typeof d.lng !== 'number' || typeof d.lat !== 'number') throw new Error('points: item ' + i + ' has no lng/lat');
      const key = this.o.label;
      const name = key == null ? '' : typeof key === 'function' ? lab(d, i) : (d[key] ?? '');
      return { type: 'Feature', id: i, properties: { _c: col(d, i), _r: siz(d, i), _n: name || '' }, geometry: { type: 'Point', coordinates: [d.lng, d.lat] }, _t: atf(d, i) + i * this.o.stagger, _p: pls(d, i) };
    });
    this.id = scene.uid('pts');
    this.at = this.features.reduce((m, f) => Math.min(m, f._t), Infinity); // first appearance (o.at may be a function)
    if (!isFinite(this.at)) this.at = 0;
  }
  mount(map) {
    const o = this.o, th = this.scene.theme, before = slotId(o.slot);
    // _w: the colour a point flashes when it lands (cools to _c within ~1 s)
    const hot = (c) => { try { return mix(c, '#ffffff', th.dark ? 0.7 : 0.35); } catch { return c; } };
    map.addSource(this.id, { type: 'geojson', data: { type: 'FeatureCollection', features: this.features.map(({ _t, _p, ...f }) => ({ ...f, properties: { ...f.properties, _w: hot(f.properties._c) } })) } });
    const st = (n) => ['coalesce', ['feature-state', n], 0];
    const k = st('k'), q = st('q'), a = st('a'), h = st('h'), r = ['get', '_r'];
    const color = this.o.flash === false ? ['get', '_c'] : ['interpolate', ['linear'], h, 0, ['get', '_c'], 1, ['get', '_w']];
    if (o.pulse) {
      // a ring that leaves fast and slows down, thinning and fading as it goes
      const ring = ['-', 1, ['^', ['-', 1, q], 3]];
      map.addLayer({ id: this.id + '-pulse', type: 'circle', source: this.id, paint: { 'circle-radius': ['+', ['*', r, ['+', 1, ['*', 3.6, ring]]], ['*', 10, ring]], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': color, 'circle-stroke-width': ['+', 0.4, ['*', 1.3, ['-', 1, q]]], 'circle-stroke-opacity': ['*', ['^', ['-', 1, q], 2.2], ['min', 1, ['*', q, 12]], a, 0.85] } }, before);
    }
    // a soft halo: strong while the point is fresh, settling to a quieter glow (dense clouds don't turn to fog)
    if (o.glow) map.addLayer({ id: this.id + '-glow', type: 'circle', source: this.id, paint: { 'circle-radius': ['*', r, ['+', 2.6, ['*', 1.6, h]], k], 'circle-color': color, 'circle-blur': 1, 'circle-opacity': ['*', a, ['+', 0.26, ['*', 0.5, h]], o.glow === true ? 1 : o.glow] } }, before);
    map.addLayer({ id: this.id, type: 'circle', source: this.id, paint: { 'circle-radius': ['*', r, k], 'circle-color': color, 'circle-opacity': ['*', a, o.opacity], 'circle-blur': o.blur, 'circle-stroke-color': th.dark ? '#0d0d0d' : th.bg, 'circle-stroke-width': o.stroke ? 1.2 : 0, 'circle-stroke-opacity': ['*', a, 0.7] } }, before);
    if (o.label != null) {
      map.addLayer({
        id: this.id + '-label', type: 'symbol', source: this.id, minzoom: o.labelMinZoom ?? 0,
        layout: { 'text-field': ['get', '_n'], 'text-font': ['Bamba Sans Medium'], 'text-size': o.labelSize, 'text-anchor': 'left', 'text-offset': [0.75, 0], 'text-max-width': 9, 'text-padding': 3, 'text-optional': true, 'text-justify': 'left', 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.7 },
        paint: { 'text-color': o.labelColor || th.k(0.86), 'text-halo-color': th.halo, 'text-halo-width': 1.6, 'text-opacity': a },
      });
    }
    this._state = new Array(this.features.length).fill('');
  }
  update(t, map) {
    const dur = Math.max(0.05, this.dur), fadeOut = this.end !== null ? 1 - getEase('inOutCubic')(prog(t, this.end, this.outDur)) : 1;
    const dk = this.o.decay, decay = dk ? (typeof dk === 'number' ? { dur: dk, to: 0.35 } : { dur: dk.dur ?? 3, to: dk.to ?? 0.35 }) : null;
    for (let i = 0; i < this.features.length; i++) {
      const age = t - this.features[i]._t, p = prog(age, 0, dur);
      // pop: a quick overshoot that settles (pure function of age)
      const k = p <= 0 ? 0 : popEase(p);
      const h = this.o.flash === false || age < 0 ? 0 : Math.exp(-Math.max(0, age) / 0.35) * clamp(age / 0.05);
      const pulse = this.features[i]._p, q = pulse && age > 0 ? clamp(age / pulse) : 0;
      let a = Math.min(1, p * 2.5) * fadeOut;
      if (decay && age > 0) a *= 1 - (1 - decay.to) * smooth((age - 0.6) / decay.dur);
      const s = { k: +k.toFixed(4), a: +a.toFixed(4), q: +q.toFixed(4), h: +h.toFixed(3) };
      const sig = s.k + ',' + s.a + ',' + s.q + ',' + s.h;
      if (this._state[i] === sig) continue;
      this._state[i] = sig;
      map.setFeatureState({ source: this.id, id: i }, s);
    }
  }
}
/** Pop-in: rises fast, overshoots ~4 %, settles without wobbling. */
const popEase = (p) => 1 - Math.exp(-7 * p) * Math.cos(6.2 * p) * (1 - p) ** 0.5;

/** Extruded shape (a highlighted building, a bar on the map). Height grows in on `at`. */
export class ExtrudeEl extends Timed {
  constructor(scene, geom, o = {}) {
    check(o, ['color', 'height', 'base', 'opacity'], 's.extrude()');
    super(scene, o, { dur: 1.2, ease: 'outQuart' });
    this.o = { color: scene.theme.accent, height: 100, base: 0, opacity: 0.92, ...o };
    this.data = toFC(geom);
    this.id = scene.uid('ext');
  }
  mount(map) {
    map.addSource(this.id, { type: 'geojson', data: this.data });
    map.addLayer({ id: this.id, type: 'fill-extrusion', source: this.id, paint: { 'fill-extrusion-color': this.o.color, 'fill-extrusion-height': 0, 'fill-extrusion-base': this.o.base, 'fill-extrusion-opacity': this.o.opacity, 'fill-extrusion-vertical-gradient': true } });
    this._key = null;
  }
  update(t, map) {
    const v = this.vis(t), p = prog(t, this.at, this.dur);
    // rises with a long soft landing; the block is lit while it grows and fades in over the first fifth
    const key = v.toFixed(5) + ':' + p.toFixed(4);
    if (key === this._key) return;
    this._key = key;
    map.setPaintProperty(this.id, 'fill-extrusion-height', this.o.base + (this.o.height - this.o.base) * v);
    map.setPaintProperty(this.id, 'fill-extrusion-opacity', +(this.o.opacity * clamp(p * 5)).toFixed(4));
    try { map.setPaintProperty(this.id, 'fill-extrusion-color', mix(this.o.color, '#ffffff', 0.35 * (1 - smooth(p)) * (p > 0 ? 1 : 0))); } catch { /* non-hex colour: keep it */ }
    map.setLayoutProperty(this.id, 'visibility', v > 0.001 ? 'visible' : 'none');
  }
}

const valueFn = (v, what) => {
  if (typeof v === 'function') return v;
  if (typeof v === 'string') return (d) => +(d[v] ?? d.properties?.[v]);
  throw new Error(`${what}: value must be a property name or a function (d, i) => number`);
};
/** value → 0..1 on a linear / sqrt / log scale between domain[0] and domain[1]. */
function scaler(values, domain, scale) {
  const ok = values.filter((v) => Number.isFinite(v));
  const [lo, hi] = domain || [Math.min(...ok), Math.max(...ok)];
  const f = scale === 'log' ? (v) => Math.log10(Math.max(1e-9, v)) : scale === 'sqrt' ? (v) => Math.sqrt(Math.max(0, v)) : (v) => v;
  if (!['linear', 'log', 'sqrt'].includes(scale)) throw new Error(`Unknown scale "${scale}". Valid: linear, sqrt, log`);
  const a = f(lo), b = f(hi);
  return (v) => (Number.isFinite(v) ? (b === a ? 1 : clamp((f(v) - a) / (b - a))) : null);
}
/** Colour ramp (2+ stops, evenly spaced) → (0..1) => hex. */
const rampColor = (cols) => (k) => { const x = clamp(k) * (cols.length - 1), i = Math.min(cols.length - 2, Math.floor(x)); return mix(cols[i], cols[i + 1], x - i); };

/**
 * Regions coloured by a value, revealed one after another (choropleth): countries, states, districts.
 * features: Feature[] | FeatureCollection | s.countries(...) result.
 */
export class ChoroplethEl extends Timed {
  constructor(scene, features, o = {}) {
    check(o, ['value', 'colors', 'domain', 'scale', 'stagger', 'order', 'fill', 'stroke', 'strokeWidth', 'flash', 'slot', 'missing'], 's.choropleth()');
    super(scene, o, { dur: 0.7 });
    const th = scene.theme;
    this.o = { colors: [mix(th.bg, th.accent, th.dark ? 0.22 : 0.15), th.accent], scale: 'linear', stagger: 0.06, order: 'west', fill: 0.88, stroke: true, strokeWidth: 0.8, flash: true, slot: 'low', ...o };
    if (o.value == null) throw new Error("s.choropleth(): pass value: 'propertyName' or (feature, i) => number");
    if (!Array.isArray(this.o.colors) || this.o.colors.length < 2) throw new Error('s.choropleth(): colors must be an array of 2+ colours (low → high)');
    const fc = rewind(toFC(features)), val = valueFn(o.value, 's.choropleth()');
    const values = fc.features.map((f, i) => +val(f, i));
    const k = scaler(values, o.domain, this.o.scale), col = rampColor(this.o.colors);
    const center = (f) => { try { return centroid(f); } catch { return [0, 0]; } };
    const items = fc.features.map((f, i) => ({ f, i, v: values[i], c: center(f) }));
    const ord = this.o.order;
    const sorters = { west: (a, b) => a.c[0] - b.c[0], east: (a, b) => b.c[0] - a.c[0], north: (a, b) => b.c[1] - a.c[1], south: (a, b) => a.c[1] - b.c[1], value: (a, b) => (a.v ?? -Infinity) - (b.v ?? -Infinity), none: () => 0 };
    if (typeof ord !== 'function' && !sorters[ord]) throw new Error(`Unknown choropleth order "${ord}". Valid: ${Object.keys(sorters).join(', ')}, or (a, b) => number on features`);
    const sorted = items.slice().sort(typeof ord === 'function' ? (a, b) => ord(a.f, b.f) : sorters[ord]);
    sorted.forEach((x, n) => { x.t = this.at + n * this.o.stagger; });
    const missing = this.o.missing ?? (th.dark ? mix(th.bg, '#ffffff', 0.08) : mix(th.bg, '#000000', 0.08));
    this.features = items.map((x) => {
      const kk = k(x.v), c = kk == null ? missing : col(kk);
      return { type: 'Feature', id: x.i, properties: { _c: c, _w: mix(c, '#ffffff', th.dark ? 0.55 : 0.3), _v: x.v }, geometry: x.f.geometry, _t: x.t };
    });
    this.dur = (items.length - 1) * this.o.stagger + this.dur;
    this._step = o.dur ?? 0.7;
    this.id = scene.uid('choro');
  }
  /** Time at which feature i (input order) lands. */
  timeOf(i) { return this.features[i]._t; }
  mount(map) {
    const o = this.o, th = this.scene.theme, before = slotId(o.slot);
    map.addSource(this.id, { type: 'geojson', data: { type: 'FeatureCollection', features: this.features.map(({ _t, ...f }) => f) }, tolerance: 0.3 });
    const st = (n) => ['coalesce', ['feature-state', n], 0];
    const color = ['interpolate', ['linear'], st('h'), 0, ['get', '_c'], 1, ['get', '_w']]; // h ≤ 0.35 on the fill: a lift, not a wash
    map.addLayer({ id: this.id, type: 'fill', source: this.id, paint: { 'fill-color': color, 'fill-opacity': ['*', st('a'), o.fill], 'fill-antialias': true } }, before);
    // hairline seams in the background colour keep neighbouring regions apart; the landing edge flares
    if (o.stroke) map.addLayer({ id: this.id + '-seam', type: 'line', source: this.id, layout: { 'line-join': 'round' }, paint: { 'line-color': typeof o.stroke === 'string' ? o.stroke : th.bg, 'line-width': o.strokeWidth, 'line-opacity': ['*', st('a'), 0.9] } }, before);
    if (o.flash) map.addLayer({ id: this.id + '-edge', type: 'line', source: this.id, layout: { 'line-join': 'round' }, paint: { 'line-color': ['get', '_w'], 'line-width': 1.6, 'line-opacity': ['*', st('e'), 0.9] } }, before);
    this._state = new Array(this.features.length).fill('');
  }
  update(t, map) {
    const out = this.end === null ? 1 : 1 - getEase('inOutCubic')(prog(t, this.end, this.outDur));
    for (let i = 0; i < this.features.length; i++) {
      const age = t - this.features[i]._t, p = prog(age, 0, this._step);
      const a = getEase('outCubic')(p) * out;
      const h = this.o.flash && age > 0 ? Math.exp(-age / 0.45) * clamp(age / 0.08) * out : 0;
      const s = { a: +a.toFixed(4), h: +(h * 0.35).toFixed(3), e: +h.toFixed(3) }, sig = s.a + ',' + s.e;
      if (this._state[i] === sig) continue;
      this._state[i] = sig;
      map.setFeatureState({ source: this.id, id: i }, s);
    }
  }
}

/**
 * Waves expanding from a point to a real radius (range, blast radius, reach), optionally leaving range rings.
 * The waves are map-aligned circles sized each frame; the rings are true geodesic circles.
 */
export class RippleEl extends Timed {
  constructor(scene, center, o = {}) {
    check(o, ['radius', 'count', 'every', 'color', 'width', 'rings', 'fill', 'slot', 'opacity'], 's.ripple()');
    super(scene, o, { dur: 2.4 });
    if (!Array.isArray(center) || typeof center[0] !== 'number') throw new Error('s.ripple(center, o): center must be [lng, lat]');
    this.o = { radius: 100, count: 3, every: 0.8, color: scene.theme.accent, width: 1.6, rings: false, fill: true, slot: 'top', opacity: 1, ...o };
    if (!(this.o.radius > 0)) throw new Error('s.ripple(): radius is in km and must be > 0');
    this.center = center.slice(0, 2);
    this.wave = this.dur;
    this.dur = (this.o.count - 1) * this.o.every + this.wave;
    const R = this.o.radius, r = this.o.rings;
    this.rings = r === true ? [R] : Array.isArray(r) ? r : typeof r === 'number' ? Array.from({ length: r }, (_, i) => (R * (i + 1)) / r) : [];
    this.id = scene.uid('ripple');
  }
  /** Radius (km) of the first wave at time t. */
  radiusAt(t) { return this.o.radius * getEase('outCubic')(prog(t, this.at, this.wave)); }
  mount(map) {
    const o = this.o, before = slotId(o.slot), c = o.color;
    map.addSource(this.id, { type: 'geojson', data: { type: 'FeatureCollection', features: Array.from({ length: o.count }, (_, i) => ({ type: 'Feature', id: i, properties: {}, geometry: { type: 'Point', coordinates: this.center } })) } });
    const st = (n) => ['coalesce', ['feature-state', n], 0];
    const flat = { 'circle-pitch-alignment': 'map', 'circle-pitch-scale': 'map' };
    if (o.fill) map.addLayer({ id: this.id + '-disc', type: 'circle', source: this.id, paint: { ...flat, 'circle-radius': st('r'), 'circle-color': c, 'circle-blur': 0.35, 'circle-opacity': ['*', st('o'), 0.09 * o.opacity] } }, before);
    map.addLayer({ id: this.id + '-wake', type: 'circle', source: this.id, paint: { ...flat, 'circle-radius': ['max', 0, ['-', st('r'), o.width * 2.5]], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': c, 'circle-stroke-width': o.width * 5, 'circle-stroke-opacity': ['*', st('o'), 0.14 * o.opacity] } }, before);
    map.addLayer({ id: this.id, type: 'circle', source: this.id, paint: { ...flat, 'circle-radius': st('r'), 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': mix(c, '#ffffff', 0.25), 'circle-stroke-width': o.width, 'circle-stroke-opacity': ['*', st('o'), 0.95 * o.opacity] } }, before);
    if (this.rings.length) {
      const rs = this.id + '-rings';
      map.addSource(rs, { type: 'geojson', data: { type: 'FeatureCollection', features: this.rings.map((km, i) => ({ type: 'Feature', id: i, properties: {}, geometry: { type: 'LineString', coordinates: circle(this.center, km, 160).geometry.coordinates[0] } })) } });
      map.addLayer({ id: rs, type: 'line', source: rs, paint: { 'line-color': c, 'line-width': 1, 'line-opacity': ['*', st('o'), 0.55 * o.opacity] } }, before);
    }
    this._ring = new Array(this.rings.length).fill(-1);
  }
  update(t, map) {
    const o = this.o, out = this.end === null ? 1 : 1 - getEase('inOutCubic')(prog(t, this.end, this.outDur));
    // map-aligned circle radius is in "map pixels": metres per pixel at this zoom and latitude
    // (on the globe the whole sphere shares the scale of the camera's latitude; blend as it flattens to mercator)
    const tr = this.scene._tr?.(), g = this.scene._globeness ? this.scene._globeness() : this.scene.cfg.globe ? clamp(tr?._globeness ?? 1) : 0, cos = (d) => Math.cos((d * Math.PI) / 180);
    const mpp = (40075016.686 * (g * cos(map.getCenter().lat) + (1 - g) * cos(this.center[1]))) / (512 * 2 ** map.getZoom());
    for (let i = 0; i < o.count; i++) {
      const p = prog(t, this.at + i * o.every, this.wave);
      const op = p <= 0 || p >= 1 ? 0 : (1 - p) ** 1.4 * clamp(p * 12) * out;
      const r = (o.radius * 1000 * getEase('outCubic')(p)) / mpp;
      map.setFeatureState({ source: this.id, id: i }, { r: +r.toFixed(2), o: +op.toFixed(4) });
    }
    // each range ring lights up as the first wave reaches it and stays
    const R = o.radius;
    for (let i = 0; i < this.rings.length; i++) {
      const reach = 1 - Math.cbrt(1 - clamp(this.rings[i] / R)); // outCubic⁻¹: when the first wave gets there
      const v = +(clamp((t - (this.at + reach * this.wave)) / 0.5) * out).toFixed(4);
      if (v !== this._ring[i]) { map.setFeatureState({ source: this.id + '-rings', id: i }, { o: v }); this._ring[i] = v; }
    }
  }
}

/**
 * Columns rising from points by value (2.5D data map). items like s.points(); value: property name or (d, i) => number.
 * Heights in metres: the tallest bar gets `max` (default: a quarter of the data's extent).
 */
export class BarsEl extends Timed {
  constructor(scene, items, o = {}) {
    check(o, ['value', 'max', 'size', 'shape', 'color', 'opacity', 'stagger', 'scale', 'domain'], 's.bars()');
    super(scene, o, { dur: 1.1 });
    this.o = { color: scene.theme.accent, opacity: 0.95, stagger: 0.05, shape: 'square', scale: 'linear', ...o };
    if (o.value == null) throw new Error("s.bars(): pass value: 'propertyName' or (d, i) => number");
    if (!['square', 'round'].includes(this.o.shape)) throw new Error(`Unknown bars shape "${this.o.shape}". Valid: square, round`);
    const list = items.type === 'FeatureCollection' ? items.features : items;
    const rows = list.map((it, i) => {
      const d = it.type === 'Feature' ? { ...it.properties, lng: it.geometry.coordinates[0], lat: it.geometry.coordinates[1] } : Array.isArray(it) ? { lng: it[0], lat: it[1], value: it[2] } : it;
      if (typeof d.lng !== 'number' || typeof d.lat !== 'number') throw new Error('s.bars(): item ' + i + ' has no lng/lat');
      return d;
    });
    const val = valueFn(o.value, 's.bars()'), values = rows.map((d, i) => val(d, i));
    const bb = bbox(rows.map((d) => [d.lng, d.lat]));
    const diag = Math.max(1, haversine([bb[0], bb[1]], [bb[2], bb[3]]));
    const max = this.o.max ?? diag * 1000 * 0.25, size = this.o.size ?? Math.max(0.02, diag * 0.011);
    const k = scaler(values, o.domain ?? [0, Math.max(...values.filter(Number.isFinite))], this.o.scale);
    const fn = (v) => (typeof v === 'function' ? v : () => v);
    const col = fn(this.o.color), atf = fn(o.at ?? this.at), th = scene.theme;
    const steps = this.o.shape === 'round' ? 28 : 4;
    this.heights = values.map((v) => (k(v) ?? 0) * max);
    this.features = rows.map((d, i) => {
      const ring = circle([d.lng, d.lat], size / (steps === 4 ? Math.SQRT2 : 2), steps).geometry.coordinates[0];
      const sq = steps === 4 ? ring.map(([x, y]) => [x, y]) : ring;
      const c = col(d, i);
      return { type: 'Feature', id: i, properties: { _c: c, _w: mix(c, '#ffffff', th.dark ? 0.5 : 0.3), _h: this.heights[i] }, geometry: { type: 'Polygon', coordinates: [steps === 4 ? rot45(sq, [d.lng, d.lat]) : sq] }, _t: atf(d, i) + i * this.o.stagger };
    });
    this.at = Math.min(...this.features.map((f) => f._t));
    this._rise = this.dur;
    this.dur = Math.max(...this.features.map((f) => f._t)) - this.at + this._rise;
    this.id = scene.uid('bars');
  }
  mount(map) {
    map.addSource(this.id, { type: 'geojson', data: { type: 'FeatureCollection', features: this.features.map(({ _t, ...f }) => ({ ...f, properties: { ...f.properties, _t } })) } });
    const st = (n) => ['coalesce', ['feature-state', n], 0];
    this._cut = null;
    // a column that has not started would still show its footprint (extrusions ignore alpha): a filter on
    // the start time keeps it out until it rises (changes only when a new column starts).
    map.addLayer({ id: this.id, type: 'fill-extrusion', source: this.id, filter: ['<', ['get', '_t'], -1e9], paint: { 'fill-extrusion-color': ['interpolate', ['linear'], st('h'), 0, ['get', '_c'], 1, ['get', '_w']], 'fill-extrusion-height': ['*', ['get', '_h'], st('g')], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': this.o.opacity, 'fill-extrusion-vertical-gradient': true } });
    this._state = new Array(this.features.length).fill('');
    this._op = null;
  }
  update(t, map) {
    const out = this.end === null ? 1 : 1 - getEase('inOutCubic')(prog(t, this.end, this.outDur));
    for (let i = 0; i < this.features.length; i++) {
      const p = prog(t, this.features[i]._t, this._rise);
      // fast rise, slight overshoot, soft landing; the column glows while it grows
      const g = p <= 0 ? 0 : (1 - (1 - p) ** 4) * (1 + 0.04 * Math.sin(Math.PI * clamp((p - 0.45) / 0.55))) * out;
      const h = p <= 0 ? 0 : (1 - smooth(p)) * 0.9;
      const s = { g: +g.toFixed(4), h: +h.toFixed(3) }, sig = s.g + ',' + s.h;
      if (this._state[i] === sig) continue;
      this._state[i] = sig;
      map.setFeatureState({ source: this.id, id: i }, s);
    }
    let cut = -1e9;
    for (const f of this.features) if (f._t < t && f._t > cut) cut = f._t;
    if (cut !== this._cut) { map.setFilter(this.id, ['<=', ['get', '_t'], cut]); this._cut = cut; }
    const op = +(this.o.opacity * (out > 0.001 ? clamp(out * 3) : 0)).toFixed(3);
    if (op !== this._op) { map.setPaintProperty(this.id, 'fill-extrusion-opacity', op); this._op = op; }
  }
}
/** Rotate a ring 45° around c on the local plane (so a 4-step circle becomes an axis-aligned square). */
function rot45(ring, c) {
  const k = Math.cos((c[1] * Math.PI) / 180), s = Math.SQRT1_2;
  return ring.map(([x, y]) => { const dx = (x - c[0]) * k, dy = y - c[1]; return [c[0] + (dx * s - dy * s) / k, c[1] + dx * s + dy * s]; });
}
export { bbox, mix, rgba, unwrap };
