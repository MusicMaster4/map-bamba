// Atlas typography drawn inside the map: lettering along a path (a river's name following the river)
// and spaced capitals across a region. Both are MapLibre symbol layers with one point symbol per
// letter, so they lie on the map (tilt with the pitch, wrap the globe, sit under the overlay).
//
// How it works. Every letter is laid out once, at the first frame, on the map plane: its position and
// rotation come from our own layout (canvas-measured advances with kerning, a smoothed baseline, the
// tracking we want). The glyph size follows the map (`text-size` grows ×2 per zoom level), so the word
// behaves like printed lettering: tracking and curvature hold at every zoom and pitch, and placement is
// a fixed set of point symbols (allow-overlap) — nothing to re-place frame to frame, identical in every
// render worker. Per frame only feature-state opacities change (no setData, no layout changes).
// `icon-offset` is set on purpose: MapLibre then skips the partial "perspective ratio" it applies to
// pitched symbols, so far letters shrink exactly like the map does instead of ballooning.
import { Timed, LineEl } from './layers.js';
import { ease as getEase, prog, clamp, check } from './ease.js';
import { mercX, mercY, unmercX, unmercY, unwrap, toFC } from './geo.js';

// ---- fonts: the map's SDF glyph stacks and the webfont each one was built from (scripts/build-glyphs.js) ----
const FONTS = {
  'Bamba Sans': ['normal 440 normal', 'Archivo'],
  'Bamba Sans Medium': ['normal 580 normal', 'Archivo'],
  'Bamba Condensed': ['normal 600 semi-condensed', 'Archivo'],
  'Bamba Serif Italic': ['italic 420 normal', 'Newsreader'],
};
let _ctx;
/** Advance of every prefix of `chars` (px at `px`), so kerning pairs are kept: x[i] = left edge of letter i. */
function measure(chars, font, px, scene) {
  const [spec, family] = FONTS[font];
  const css = `${spec} ${px}px ${family}`;
  if (document.fonts && !document.fonts.check(css, chars.join(''))) scene.warn(`maptext: font "${font}" not loaded yet; letter spacing may be off`);
  _ctx ??= document.createElement('canvas').getContext('2d');
  _ctx.font = css;
  if ('fontKerning' in _ctx) _ctx.fontKerning = 'normal';
  const x = [0];
  for (let i = 1; i <= chars.length; i++) x.push(_ctx.measureText(chars.slice(0, i).join('')).width);
  return x;
}

// ---- styles: a small set that looks right ----
const PATH_STYLES = {
  // serif italic, the classic for rivers and seas
  water: { font: 'Bamba Serif Italic', size: 22, spacing: 0.12, side: 'above', gap: 0.72, color: (th) => th.k(0.84), halo: 1.1, upper: false },
  // a road's name sits on the road, cut out of it by a halo
  road: { font: 'Bamba Sans Medium', size: 15, spacing: 0.04, side: 'on', gap: 0, color: (th) => th.k(0.92), halo: 2.2, upper: false },
  // spaced condensed caps beside a border
  border: { font: 'Bamba Condensed', size: 13, spacing: 0.34, side: 'above', gap: 0.85, color: (th) => th.k(0.62), halo: 1, upper: true },
  // a small remark written along something ("1 800 km de rio")
  note: { font: 'Bamba Sans', size: 16, spacing: 0.03, side: 'above', gap: 0.8, color: (th) => th.k(0.9), halo: 1.4, upper: false },
};
const AREA_STYLES = {
  region: { font: 'Bamba Condensed', size: 26, opacity: 0.5, track: [0.3, 1.9], color: (th) => th.fg, halo: 0 },
  country: { font: 'Bamba Sans Medium', size: 30, opacity: 0.55, track: [0.35, 1.6], color: (th) => th.fg, halo: 0 },
  water: { font: 'Bamba Serif Italic', size: 26, opacity: 0.55, track: [0.3, 1.6], color: (th) => th.k(0.8), halo: 0 },
};
const pick = (table, name, what) => {
  const st = table[name];
  if (!st) throw new Error(`${what}: unknown style "${name}". Valid: ${Object.keys(table).join(', ')}`);
  return st;
};

// ---- plane geometry (Web-Mercator scaled to px at the reference zoom) ----
const toPlane = (p, Z) => [mercX(p[0]) * Z, mercY(p[1]) * Z];
const fromPlane = (q, Z) => { let lng = unmercX(q[0] / Z); lng = ((((lng + 180) % 360) + 360) % 360) - 180; return [lng, unmercY(q[1] / Z)]; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]);
const smoothstep = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
function cumul(P) { const c = new Float64Array(P.length); for (let i = 1; i < P.length; i++) c[i] = c[i - 1] + len(sub(P[i], P[i - 1])); return c; }
/** Point at arc length s (clamped linear extrapolation is done by the caller). */
function pointAt(P, C, s) {
  const n = P.length - 1;
  if (s <= 0) { const d = sub(P[1], P[0]), l = len(d) || 1; return [P[0][0] + (d[0] / l) * s, P[0][1] + (d[1] / l) * s]; }
  if (s >= C[n]) { const d = sub(P[n], P[n - 1]), l = len(d) || 1, e = s - C[n]; return [P[n][0] + (d[0] / l) * e, P[n][1] + (d[1] / l) * e]; }
  let lo = 0, hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (C[m] <= s) lo = m; else hi = m; }
  const k = (s - C[lo]) / (C[hi] - C[lo] || 1);
  return [P[lo][0] + (P[hi][0] - P[lo][0]) * k, P[lo][1] + (P[hi][1] - P[lo][1]) * k];
}
/** Uniform resampling every `step` px, extended straight by `ext` px at both ends (so text may overhang a short path). */
function resample(P, step, ext = 0) {
  const C = cumul(P), out = [];
  for (let s = -ext; s <= C[C.length - 1] + ext + 1e-9; s += step) out.push(pointAt(P, C, s));
  return out;
}
/** Three passes of a moving average (≈ Gaussian, σ ≈ 0.5·win px), ends held by clamping. */
function smooth(P, win, step) {
  const h = Math.max(1, Math.round(win / step / 2));
  let A = P;
  for (let pass = 0; pass < 3; pass++) {
    const n = A.length, B = new Array(n), sx = new Float64Array(n + 1), sy = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) { sx[i + 1] = sx[i] + A[i][0]; sy[i + 1] = sy[i] + A[i][1]; }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - h), b = Math.min(n - 1, i + h), k = b - a + 1;
      // keep the window symmetric near the ends so the curve is not pulled inwards
      const w = Math.min(i - a, b - i), a2 = i - w, b2 = i + w;
      B[i] = w === h || k === 1 ? [(sx[b + 1] - sx[a]) / k, (sy[b + 1] - sy[a]) / k] : [(sx[b2 + 1] - sx[a2]) / (2 * w + 1), (sy[b2 + 1] - sy[a2]) / (2 * w + 1)];
    }
    A = B;
  }
  return A;
}
/** Sub-polyline between arc lengths s0..s1 (sampled every `step`). */
function slice(P, C, s0, s1, step) { const out = []; for (let s = s0; s < s1; s += step) out.push(pointAt(P, C, s)); out.push(pointAt(P, C, s1)); return out; }
const wrapPi = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

/** Parts of anything line-like (coords, Feature, FeatureCollection, (Multi)LineString, s.line(), s.route()). */
function partsOf(g) {
  if (!g) throw new Error('s.pathText(): missing geometry');
  if (g.parts && g.metric) return g.parts.map((p) => p.coords);
  if (Array.isArray(g)) return typeof g[0]?.[0] === 'number' ? [g] : g.flatMap(partsOf);
  if (g.type === 'Feature') return partsOf(g.geometry);
  if (g.type === 'FeatureCollection') return g.features.flatMap(partsOf);
  if (g.type === 'LineString') return [g.coordinates];
  if (g.type === 'MultiLineString') return g.coordinates;
  if (g.type === 'Polygon') return [g.coordinates[0]];
  if (g.type === 'MultiPolygon') return g.coordinates.map((p) => p[0]);
  throw new Error('s.pathText(): unsupported geometry ' + (g.type || typeof g) + '. Pass coordinates, a (Multi)LineString / Feature, or a line from s.line()');
}
/** One continuous path from many pieces (OSM rivers come as dozens of ways): greedy join by nearest ends. */
function stitch(parts) {
  parts = parts.filter((p) => p.length > 1).map((p) => unwrap(p.map((c) => [c[0], c[1]])));
  if (!parts.length) throw new Error('s.pathText(): the geometry has no segments');
  if (parts.length === 1) return parts[0];
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const glen = (p) => p.reduce((s, c, i) => (i ? s + d(c, p[i - 1]) : 0), 0);
  parts.sort((a, b) => glen(b) - glen(a));
  let chain = parts.shift();
  while (parts.length) {
    let best = null;
    parts.forEach((p, i) => {
      const h = chain[0], t = chain[chain.length - 1];
      for (const [k, dist] of [['tt', d(t, p[0])], ['tr', d(t, p[p.length - 1])], ['ht', d(h, p[p.length - 1])], ['hr', d(h, p[0])]]) if (!best || dist < best.dist) best = { i, k, dist };
    });
    const p = parts.splice(best.i, 1)[0];
    if (best.k === 'tt') chain = chain.concat(p);
    else if (best.k === 'tr') chain = chain.concat(p.slice().reverse());
    else if (best.k === 'ht') chain = p.concat(chain);
    else chain = p.slice().reverse().concat(chain);
  }
  return chain;
}

// ---- shared element: a set of letters as point symbols, revealed one by one ----
class LetteringEl extends Timed {
  constructor(scene, text, o, defaults, what) {
    if (typeof text !== 'string' || !text.trim()) throw new Error(`${what}: pass the text to write, e.g. ${what.replace('()', '')}(geom, 'Rio São Francisco')`);
    super(scene, o, defaults);
    this.what = what;
    this.text = text.normalize('NFC').trim();
    this.id = scene.uid(what.includes('path') ? 'ptext' : 'atext');
    this.letters = [];
    this._built = false;
    this._state = [];
  }
  /** Camera state where `size` is true (the lettering has arrived), as { zoom, center, bearing, ... }. */
  _ref(tref) {
    const sc = this.scene, st = sc.camera.state(tref);
    const zoom = this.o.zoom ?? st.zoom + sc.globeZoomFix(st.center[1], st.zoom);
    return { ...st, zoom, Z: 512 * 2 ** zoom, B: ((st.bearing || 0) * Math.PI) / 180 };
  }
  /** Approximate screen position (px) of a plane point under the reference camera (flat, pitch ignored). */
  _screen(q, ref) {
    const c = toPlane(ref.center, ref.Z), dx = q[0] - c[0], dy = q[1] - c[1], cb = Math.cos(ref.B), sb = Math.sin(ref.B), [ox, oy] = ref.offset || [0, 0];
    return [this.scene.width / 2 + ox + dx * cb + dy * sb, this.scene.height / 2 + oy - dx * sb + dy * cb];
  }
  /** Base-map labels with the same name would print it twice: leave them out (one-time filter change). */
  _dropBase(map, names) {
    const lang = this.scene.cfg.lang;
    const keys = [...new Set(['name', 'name:latin', 'name_int', 'name:en', 'name_en', `name:${lang}`])];
    const drop = ['!', ['any', ...keys.map((k) => ['in', ['downcase', ['to-string', ['coalesce', ['get', k], '']]], ['literal', names]])]];
    for (const id of map.getLayersOrder()) {
      if (!id.startsWith('label-')) continue;
      const l = map.getLayer(id);
      if (!l || l.type !== 'symbol') continue;
      const f = map.getFilter(id);
      map.setFilter(id, f ? ['all', f, drop] : drop);
    }
  }
  mount(map) {
    // the letters are laid out at the first frame (fonts loaded, camera resolved); the layers go in now,
    // so their place in the stack does not depend on when that happens
    map.addSource(this.id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, buffer: 4 });
    const s = this.st, o = this.o, th = this.scene.theme;
    const halo = o.halo === false ? 0 : o.halo ?? s.halo;
    map.addLayer({
      id: this.id, type: 'symbol', source: this.id,
      layout: {
        'text-field': ['get', 'c'], 'text-font': [o.font || s.font], 'text-size': this.st.size,
        'text-rotate': ['get', 'r'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
        'text-anchor': 'center', 'text-padding': 0, 'text-allow-overlap': true, 'text-ignore-placement': !this.blocks,
        'symbol-placement': 'point', 'icon-offset': [0, 0], // see the note at the top of the file
      },
      paint: {
        'text-color': o.color || s.color(th), 'text-opacity': ['coalesce', ['feature-state', 'a'], 0],
        'text-halo-color': o.haloColor || th.halo, 'text-halo-width': halo, 'text-halo-blur': halo ? 0.6 : 0,
      },
    }, this._before(map));
  }
  _finish(map, letters, size, zref) {
    this.letters = letters;
    this.size = size;
    this.zref = zref;
    map.getSource(this.id).setData({ type: 'FeatureCollection', features: letters.map((l, i) => ({ type: 'Feature', id: i, properties: { c: l.c, r: +l.r.toFixed(2) }, geometry: { type: 'Point', coordinates: l.lnglat } })) });
    // grows ×2 per zoom level like the map itself (exponential base 2 between far stops is exact)
    map.setLayoutProperty(this.id, 'text-size', ['interpolate', ['exponential', 2], ['zoom'], 0, size * 2 ** -zref, 24, size * 2 ** (24 - zref)]);
    this._dropBase(map, [this.text.toLocaleLowerCase(this.scene.cfg.locale)]);
    this._state = new Array(letters.length).fill(-1);
    this._built = true;
  }
  /** 0..1: how readable the lettering is at the current camera (size on screen, inside the frame). */
  _camera(map, pts) {
    const sc = this.scene, k = 2 ** (map.getZoom() - this.zref), px = this.size * k;
    const [lo, hi] = this.legible;
    let f = smoothstep((px - lo) / (lo * 0.45)) * (1 - smoothstep((k - hi) / 0.7));
    if (f <= 0) return 0;
    // the word fades as it nears the frame's edge rather than being cut by it
    const m = 14 * (sc.overlay?.u || 1), h = px * 0.55;
    let over = 0;
    for (const p of pts) {
      if (!p.visible) { over = Infinity; break; }
      over = Math.max(over, m - (p.x - h), p.x + h - (sc.width - m), m - (p.y - h), p.y + h - (sc.height - m));
    }
    return f * (1 - smoothstep(over / (px * 1.6 + 24)));
  }
  update(t, map) {
    if (!this._built) this._build(map);
    const L = this.letters, out = this.end === null ? 1 : 1 - getEase('inOutCubic')(prog(t, this.end, this.outDur));
    const base = L.map((l) => this.easeIn(prog(t, l.start, l.fade)) * out);
    let pts = null, cam = 0;
    if (base.some((v) => v > 0)) {
      pts = L.map((l) => this.scene.project(l.lnglat));
      cam = this._camera(map, pts) * this.opacity;
    }
    for (let i = 0; i < L.length; i++) {
      const a = cam > 0 ? +(base[i] * cam * (pts[i].fade ?? 1)).toFixed(3) : 0;
      if (a === this._state[i]) continue;
      this._state[i] = a;
      map.setFeatureState({ source: this.id, id: i }, { a });
    }
  }
}

/**
 * Lettering set along a path: s.pathText(geom | line, 'Rio São Francisco', { style: 'water', at, size, spacing, side }).
 * The path is smoothed for the label only (MapLibre-style per-glyph placement on a meandering river would
 * kink), the word reads left to right whichever way the path runs, and it appears letter by letter from the
 * path's start toward its end — in step with the drawing head when `geom` is a drawn s.line().
 */
export class PathTextEl extends LetteringEl {
  constructor(scene, geom, text, o = {}) {
    check(o, ['style', 'size', 'spacing', 'offset', 'side', 'pos', 'repeat', 'color', 'opacity', 'halo', 'haloColor', 'font', 'zoom', 'follow', 'upper'], 's.pathText()');
    const st = pick(PATH_STYLES, o.style || 'water', 's.pathText()');
    if (o.side && !['above', 'below', 'on'].includes(o.side)) throw new Error(`s.pathText(): unknown side "${o.side}". Valid: above, below, on`);
    if (o.font && !FONTS[o.font]) throw new Error(`s.pathText(): unknown font "${o.font}". Valid: ${Object.keys(FONTS).join(', ')}`);
    if (o.pos != null && !(o.pos >= 0 && o.pos <= 1)) throw new Error('s.pathText(): pos is where the word is centred along the path, 0..1');
    const line = geom instanceof LineEl ? geom : null;
    super(scene, text, o, { dur: 1.6, ease: 'inOutSine', at: line?.drawSpan()?.at }, 's.pathText()');
    this.o = o;
    this.st = { ...st, size: o.size ?? st.size };
    this.line = line;
    this.path = stitch(partsOf(geom));
    this.opacity = o.opacity ?? 1;
    this.blocks = true; // base-map labels give way to the lettering
    this.legible = [8.5, 2.8]; // px below which it is too small · scale above which it is blown up
  }
  _before() { return undefined; } // above the base map's labels (they yield to it) and the scene's lines
  _build(map) {
    const sc = this.scene, o = this.o, st = this.st, size = st.size;
    const follow = !!(this.line && this.line.hasDraw && o.follow !== false);
    const span = follow ? this.line.drawSpan() : null;
    const ref = this._ref(o.zoom != null ? this.at : follow ? span.at + span.dur * 0.5 : this.at + this.dur);
    const Z = ref.Z;
    const upper = o.upper ?? st.upper;
    const chars = Array.from(upper ? this.text.toLocaleUpperCase(sc.cfg.locale) : this.text);
    const x = measure(chars, o.font || st.font, size, sc);
    const n = chars.length, track = (o.spacing ?? st.spacing) * size;
    const L = x[n] + track * (n - 1);
    // the path on the plane, resampled; ends extended so a word longer than a short path still has a baseline
    const step = Math.max(1.5, size / 8);
    const raw = resample(this.path.map((p) => toPlane(p, Z)), step, L);
    const ext = Math.round(L / step);
    const total = cumul(raw)[raw.length - 1] - 2 * L;
    const side = o.side || st.side, sign = side === 'above' ? 1 : side === 'below' ? -1 : 0;
    const gap0 = sign * ((st.gap + (o.offset ?? 0)) * size + (this.line ? this.line.o.width / 2 : 1.5));
    const copies = o.repeat === true ? Math.max(1, Math.min(8, Math.round(total / (L * 3.5)))) : o.repeat > 1 ? Math.round(o.repeat) : 1;

    let win = Math.max(size * 3, L * 0.22), letters = null;
    for (let attempt = 0; attempt < 6 && !letters; attempt++, win *= 1.6) {
      const P = smooth(raw, win, step), C = cumul(P);
      const turning = (s0, s1) => { let a = 0, prev = null; for (let s = s0; s <= s1; s += size) { const d = sub(pointAt(P, C, s + size * 0.5), pointAt(P, C, s - size * 0.5)), ang = Math.atan2(d[1], d[0]); if (prev !== null) a += Math.abs(wrapPi(ang - prev)); prev = ang; } return a; };
      const out = [], all = [];
      let kinked = false;
      for (let k = 0; k < copies; k++) {
        // where along the path: the given `pos`, or the straightest stretch near the middle of this copy's share
        let sc0;
        const a = L + (total * k) / copies, b = L + (total * (k + 1)) / copies;
        if (o.pos != null && copies === 1) sc0 = L + o.pos * total;
        else {
          let best = Infinity;
          const lo = Math.min(a + L * 0.55, (a + b) / 2), hi = Math.max(b - L * 0.55, (a + b) / 2);
          for (let i = 0; i <= 48; i++) {
            const s = lo + ((hi - lo) * i) / 48;
            const scr = [s - L / 2, s, s + L / 2].map((q) => this._screen(pointAt(P, C, q), ref));
            const off = scr.filter((p) => p[0] < 90 || p[0] > sc.width - 90 || p[1] < 90 || p[1] > sc.height - 90).length;
            const cost = turning(s - L / 2, s + L / 2) + off * 4 + Math.abs((s - a) / (b - a) - 0.5) * 3;
            if (cost < best) { best = cost; sc0 = s; }
          }
        }
        // the stretch under the word, in reading order (left to right on screen)
        const R = L * 0.75 + Math.abs(gap0) * 2 + size;
        let seg = slice(P, C, sc0 - R, sc0 + R, step);
        const sa = this._screen(seg[0], ref), sb = this._screen(seg[seg.length - 1], ref);
        const reversed = sb[0] < sa[0];
        if (reversed) seg = seg.reverse();
        // keep clear of the real (unsmoothed) path where it swings out toward the text
        let gap = gap0;
        if (sign) {
          const rawSeg = raw.filter((_, i) => C[i] >= sc0 - L / 2 && C[i] <= sc0 + L / 2); // raw[i] is P[i] before smoothing
          let dev = 0;
          for (const q of rawSeg) {
            // signed distance of the raw path from the smoothed one, measured toward the text side
            let bi = 0, bd = Infinity;
            for (let i = 0; i < seg.length; i += 2) { const d = len(sub(q, seg[i])); if (d < bd) { bd = d; bi = i; } }
            const i0 = Math.max(0, bi - 1), i1 = Math.min(seg.length - 1, bi + 1), t = sub(seg[i1], seg[i0]), tl = len(t) || 1;
            const nUp = [t[1] / tl, -t[0] / tl], v = sub(q, seg[bi]);
            dev = Math.max(dev, sign * (v[0] * nUp[0] + v[1] * nUp[1]));
          }
          gap = gap0 + sign * Math.min(dev, size * 2.5);
        }
        // the baseline: the smoothed stretch pushed off to the side
        const off = seg.map((q, i) => {
          const t = sub(seg[Math.min(seg.length - 1, i + 1)], seg[Math.max(0, i - 1)]), tl = len(t) || 1;
          return [q[0] + (t[1] / tl) * gap, q[1] - (t[0] / tl) * gap];
        });
        const OC = cumul(off), mid = OC[OC.length - 1] / 2;
        let prevAng = null;
        for (let i = 0; i < n; i++) {
          if (chars[i] === ' ') continue;
          const adv = x[i + 1] - x[i], s = mid - L / 2 + x[i] + track * i + adv / 2;
          const c = pointAt(off, OC, s), h = Math.max(adv, size * 0.4) / 2;
          const d = sub(pointAt(off, OC, s + h), pointAt(off, OC, s - h)), ang = Math.atan2(d[1], d[0]);
          if (prevAng !== null && Math.abs(wrapPi(ang - prevAng)) > (22 * Math.PI) / 180) kinked = true;
          prevAng = ang;
          // where this letter sits along the path (for the reveal order): arc length of the nearest smoothed point
          const along = ((sc0 + (reversed ? -1 : 1) * (s - mid)) - L) / (total || 1);
          all.push({ c: chars[i], q: c, r: (ang * 180) / Math.PI, along: clamp(along) });
        }
        out.push(...all.splice(0));
      }
      if (!kinked || attempt === 5) letters = out;
    }
    // reveal: from the path's start toward its end, or as the drawing head passes each letter
    const fade = Math.min(0.6, this.dur * 0.5);
    const fs = letters.map((l) => l.along), f0 = Math.min(...fs), f1 = Math.max(...fs);
    const res = letters.map((l) => {
      const lnglat = fromPlane(l.q, Z);
      let start;
      if (follow) start = Math.max(this.o.at ?? -Infinity, this.line.timeAt(lnglat) + 0.05);
      else start = this.at + ((l.along - f0) / (f1 - f0 || 1)) * Math.max(0, this.dur - fade);
      return { c: l.c, r: l.r, lnglat, start, fade: follow ? 0.5 : fade };
    });
    if (follow) this.at = Math.min(...res.map((l) => l.start));
    this._finish(map, res, size, ref.zoom);
  }
}

// ---- polygon helpers for the area label ----
function polysOf(g) {
  const out = [];
  for (const f of toFC(g).features) {
    const gm = f.geometry;
    if (!gm) continue;
    if (gm.type === 'Polygon') out.push(gm.coordinates);
    else if (gm.type === 'MultiPolygon') out.push(...gm.coordinates);
  }
  if (!out.length) throw new Error(`s.areaLabel(): the geometry has no polygon (got ${toFC(g).features.map((f) => f.geometry?.type).join(', ') || 'nothing'}). Pass a Polygon / MultiPolygon, a Feature, or await s.place(…) of a region`);
  return out;
}
const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); };
function thin(r, tol) { const out = [r[0]]; for (const p of r) if (len(sub(p, out[out.length - 1])) >= tol) out.push(p); if (out.length < 4) return r; return out; }
function insidePoly(p, rings) {
  let c = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > p[1] !== r[j][1] > p[1] && p[0] < ((r[j][0] - r[i][0]) * (p[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
}
function edgeDist(p, rings) {
  let best = Infinity;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[j], b = r[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const u = l2 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2) : 0;
    const d = Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy);
    if (d < best) best = d;
  }
  return best;
}
/** Signed distance to the outline (> 0 inside). */
const sdist = (p, rings) => (insidePoly(p, rings) ? 1 : -1) * edgeDist(p, rings);
/** Pole of inaccessibility (the interior point farthest from the outline), by grid search + refinement. */
function pole(rings) {
  const o = rings[0];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of o) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  let best = { p: [(x0 + x1) / 2, (y0 + y1) / 2], d: -Infinity }, cell = Math.max(x1 - x0, y1 - y0) / 40;
  const inner = [];
  for (let x = x0 + cell / 2; x < x1; x += cell) for (let y = y0 + cell / 2; y < y1; y += cell) {
    const p = [x, y], d = sdist(p, rings);
    if (d > 0) inner.push(p);
    if (d > best.d) best = { p, d };
  }
  for (let round = 0; round < 3; round++) {
    const c = best.p, h = cell;
    cell /= 4;
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) { const p = [c[0] + (i * h) / 4, c[1] + (j * h) / 4], d = sdist(p, rings); if (d > best.d) best = { p, d }; }
  }
  return { ...best, inner };
}
/** Interior chord through c along unit d: [u0, u1] (c + u·d stays inside for u0 < u < u1). */
function chord(c, d, rings) {
  let u0 = -Infinity, u1 = Infinity;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[j], b = r[i], e = sub(b, a), den = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(den) < 1e-12) continue;
    const w = sub(a, c), u = (w[0] * e[1] - w[1] * e[0]) / den, v = (w[0] * d[1] - w[1] * d[0]) / den;
    if (v < 0 || v > 1) continue;
    if (u < 0 && u > u0) u0 = u;
    if (u >= 0 && u < u1) u1 = u;
  }
  return [u0, u1];
}

/**
 * Spaced capitals across a region, the way atlases name them: s.areaLabel(place | geom, 'MINAS GERAIS',
 * { spread: 0.7, curve: 0.08, size, style: 'region' }). The baseline runs along the region's long axis
 * through its visual centre, bowed gently the way that keeps it inside; tracking makes the word span
 * `spread` of the region. Printed lettering: it scales with the map, and fades by itself when the region
 * stops fitting the frame or becomes too small to read.
 */
export class AreaLabelEl extends LetteringEl {
  constructor(scene, geom, text, o = {}) {
    check(o, ['style', 'size', 'spread', 'curve', 'angle', 'color', 'opacity', 'halo', 'haloColor', 'font', 'zoom', 'upper'], 's.areaLabel()');
    const st = pick(AREA_STYLES, o.style || 'region', 's.areaLabel()');
    if (o.font && !FONTS[o.font]) throw new Error(`s.areaLabel(): unknown font "${o.font}". Valid: ${Object.keys(FONTS).join(', ')}`);
    if (o.spread != null && !(o.spread > 0 && o.spread <= 1)) throw new Error('s.areaLabel(): spread is the share of the region the word spans, 0..1 (e.g. 0.7)');
    super(scene, text, o, { dur: 1.8, ease: 'inOutSine' }, 's.areaLabel()');
    this.o = o;
    this.st = { ...st, size: o.size ?? st.size };
    this.polys = polysOf(geom).map((p) => p.map((r) => unwrap(r)));
    this.opacity = o.opacity ?? st.opacity;
    this.blocks = false; // furniture: never pushes other labels away
    this.legible = [9, 2.3];
  }
  /** Just above the roads: under the scene's own lines, borders and labels (areas drawn at the default slot sit below it). */
  _before(map) { const order = map.getLayersOrder(), i = order.indexOf('@mid'); return i >= 0 ? order[i + 1] : '@top'; }
  _build(map) {
    const sc = this.scene, o = this.o, st = this.st;
    const ref = this._ref(o.zoom != null ? this.at : this.at + this.dur), Z = ref.Z;
    // the biggest piece of the region, on the plane, lightly simplified
    let rings = null, area = -1;
    for (const p of this.polys) { const r = p.map((ring) => ring.map((c) => toPlane(c, Z))), a = ringArea(r[0]); if (a > area) { area = a; rings = r; } }
    const diag = Math.hypot(...sub(rings[0].reduce((m, p) => [Math.max(m[0], p[0]), Math.max(m[1], p[1])], [-Infinity, -Infinity]), rings[0].reduce((m, p) => [Math.min(m[0], p[0]), Math.min(m[1], p[1])], [Infinity, Infinity])));
    rings = rings.map((r) => thin(r, diag / 600));
    const P = pole(rings);
    // long axis: principal direction of the interior, kept near the horizontal of the frame
    let mx = 0, my = 0;
    for (const p of P.inner) { mx += p[0]; my += p[1]; }
    mx /= P.inner.length || 1; my /= P.inner.length || 1;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of P.inner) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const pca = 0.5 * Math.atan2(2 * sxy, sxx - syy); // plane angle (y down, clockwise)
    const toScreen = (a) => { let s = wrapPi(a - ref.B); if (s > Math.PI / 2) s -= Math.PI; if (s < -Math.PI / 2) s += Math.PI; return s; };
    const MAX = (38 * Math.PI) / 180;
    const cands = o.angle != null ? [(o.angle * Math.PI) / 180] : [clamp(toScreen(pca), -MAX, MAX), 0, -0.17, 0.17, -0.35, 0.35, -0.52, 0.52];
    let best = null;
    for (const sa of cands) {
      const a = sa + ref.B, d = [Math.cos(a), Math.sin(a)];
      const [u0, u1] = chord(P.p, d, rings);
      if (!isFinite(u0) || !isFinite(u1)) continue;
      const w = u1 - u0, score = w * (1 - 0.3 * Math.min(1, Math.abs(sa) / MAX));
      if (!best || score > best.score) best = { score, d, w, u0, u1, sa };
    }
    if (!best) throw new Error('s.areaLabel(): could not find a baseline inside the region');
    const { d } = best;
    // centre: most of the way to the chord's middle (balanced), but anchored on the pole (safely inside)
    const um = ((best.u0 + best.u1) / 2) * 0.7, c = [P.p[0] + d[0] * um, P.p[1] + d[1] * um];
    const upper = o.upper ?? true;
    const chars = Array.from(upper ? this.text.toLocaleUpperCase(sc.cfg.locale) : this.text);
    const n = chars.length, font = o.font || st.font;
    let size = st.size;
    const x1 = measure(chars, font, 100, sc), nat = (s) => (x1[n] * s) / 100; // natural width scales with size
    let span = (o.spread ?? 0.7) * best.w;
    const [tmin, tmax] = st.track;
    // tracking that makes the word span `spread`; too little room → smaller type, too much → the word spans less
    if (n > 1 && (span - nat(size)) / (n - 1) < tmin * size) size = span / (nat(1) + tmin * (n - 1));
    size = Math.min(size, Math.max(4, P.d * 0.9)); // never taller than the region is thick
    const track = n > 1 ? clamp((span - nat(size)) / (n - 1), tmin * size, tmax * size) : 0;
    if (size < 9) sc.warn(`s.areaLabel("${this.text}"): the region is small at zoom ${ref.zoom.toFixed(1)} — the word is set at ${size.toFixed(1)} px`);
    const x = measure(chars, font, size, sc);
    const Lt = x[n] + track * (n - 1);
    // the baseline: a parabola through the centre, bowed (`curve` = rise / length) to whichever side keeps it deeper inside
    const nUp = [d[1], -d[0]];
    const bowAmt = (o.curve ?? 0.06) * Lt;
    const arc = (sag, half) => { const pts = []; for (let i = 0; i <= 64; i++) { const u = -1 + i / 32; pts.push([c[0] + d[0] * u * half + nUp[0] * sag * (1 - u * u), c[1] + d[1] * u * half + nUp[1] * sag * (1 - u * u)]); } return pts; };
    const depth = (pts) => Math.min(...pts.filter((_, i) => i % 4 === 0).map((p) => sdist(p, rings)));
    let pts = null, bestDepth = -Infinity;
    for (const sag of bowAmt ? [bowAmt, -bowAmt] : [0]) {
      let half = Lt / 2;
      for (let k = 0; k < 3; k++) { const A = cumul(arc(sag, half)); half *= Lt / (A[A.length - 1] || 1); }
      const cand = arc(sag, half), dp = depth(cand) + (sag > 0 ? 1e-6 : 0); // a tie bows upward
      if (dp > bestDepth) { bestDepth = dp; pts = cand; }
    }
    const C = cumul(pts), mid = C[C.length - 1] / 2;
    const res = [];
    const sweep = Math.max(0, this.dur * 0.45), fade = this.dur - sweep;
    for (let i = 0; i < n; i++) {
      if (chars[i] === ' ') continue;
      const adv = x[i + 1] - x[i], s = mid - Lt / 2 + x[i] + track * i + adv / 2, h = Math.max(adv, size * 0.4) / 2;
      const q = pointAt(pts, C, s), dd = sub(pointAt(pts, C, s + h), pointAt(pts, C, s - h));
      res.push({ c: chars[i], r: (Math.atan2(dd[1], dd[0]) * 180) / Math.PI, lnglat: fromPlane(q, Z), start: this.at + (n > 1 ? (i / (n - 1)) * sweep : 0), fade });
    }
    this._finish(map, res, size, ref.zoom);
  }
}
