// Cartographic furniture: the locator inset (s.locator) and the gradient legend of a colour scale (s.ramp).
// Both are screen-grid DOM elements (ScreenEl). Everything expensive (outlines, simplification, the
// show/hide timeline, tick layout) is computed once at mount; update(t) writes a handful of attributes.
import { ScreenEl, h, soft, expo, smooth, px } from './overlay.js';
import { ChoroplethEl } from './layers.js';
import { prog, clamp, lerp, ease as getEase } from './ease.js';
import { mix } from './color.js';
import { toFC, mercX, mercY, unmercX, unmercY, inside } from './geo.js';
import * as data from './data.js';

const D2R = Math.PI / 180;
const inOut = getEase('inOutCubic');
const f1 = (v) => (Math.round(v * 10) / 10).toString();
/** Write an attribute / style only when it changes (the value written is still a pure function of t). */
const setA = (n, k, v) => { n._v ??= {}; if (n._v[k] !== v) { n._v[k] = v; n.setAttribute(k, v); } };
const setS = (n, k, v) => { n._s ??= {}; if (n._s[k] !== v) { n._s[k] = v; n.style[k] = v; } };

// ---- geometry helpers ---------------------------------------------------------------------------

/** Polygons of a FeatureCollection as [[outer, ...holes], …] in lng/lat. */
function polysOf(fc) {
  const out = [];
  for (const f of fc.features) {
    const g = f.geometry;
    if (!g) continue;
    if (g.type === 'Polygon') out.push(g.coordinates);
    else if (g.type === 'MultiPolygon') out.push(...g.coordinates);
  }
  return out;
}
/** Shoelace area of a ring of [x, y] (signed). */
function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; }
function ringLen(r) { let L = 0; for (let i = 1; i < r.length; i++) L += Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]); return L; }
/** Douglas–Peucker on a closed ring (iterative), tolerance in the ring's units. */
function simplify(r, tol) {
  const n = r.length;
  if (n < 5) return r;
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  // split a closed ring at its farthest point from the start so both halves have a real chord
  let far = 0, fd = -1;
  for (let i = 1; i < n - 1; i++) { const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2; if (d > fd) { fd = d; far = i; } }
  keep[far] = 1;
  const stack = [[0, far], [far, n - 1]], t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = r[a], [bx, by] = r[b], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    let best = -1, bd = t2;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = r[i];
      let d;
      if (L2 === 0) d = (x - ax) ** 2 + (y - ay) ** 2;
      else { const k = clamp(((x - ax) * dx + (y - ay) * dy) / L2); d = (ax + k * dx - x) ** 2 + (ay + k * dy - y) ** 2; }
      if (d > bd) { bd = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(r[i]);
  return out;
}
const pathOf = (rings) => rings.map((r) => 'M' + r.map((p) => f1(p[0]) + ' ' + f1(p[1])).join('L') + 'Z').join('');
/** Centre longitude of a set of longitudes on the circle: the middle of what is left after the widest empty gap. */
function centreLng(lngs) {
  const s = lngs.map((l) => ((l % 360) + 540) % 360 - 180).sort((a, b) => a - b);
  if (!s.length) return 0;
  let gap = s[0] + 360 - s[s.length - 1], start = s[0]; // the wrap-around gap; the span then starts at s[0]
  for (let i = 1; i < s.length; i++) if (s[i] - s[i - 1] > gap) { gap = s[i] - s[i - 1]; start = s[i]; }
  const span = 360 - gap;
  return ((start + span / 2 + 540) % 360) - 180;
}
const norm = (lng, l0) => { while (lng - l0 > 180) lng -= 360; while (lng - l0 < -180) lng += 360; return lng; };

/**
 * The ground under the four frame corners for a camera state (same maths as MapLibre: 512 px tiles,
 * a 36.87° vertical field of view, `offset` as padding). Corners above the horizon are pulled in.
 * Returns [lng, lat] (longitudes continuous with the centre's).
 */
function footprint(scene, st) {
  const W = scene.width, H = scene.height;
  const zoom = st.zoom + scene.globeZoomFix(st.center[1], st.zoom);
  const S = 512 * 2 ** zoom, D = H / 2 / Math.tan(0.6435011087932844 / 2);
  const p = clamp(st.pitch || 0, 0, 85) * D2R, b = (st.bearing || 0) * D2R;
  const [ox, oy] = st.offset || [0, 0];
  const cx = mercX(st.center[0]), cy = mercY(st.center[1]);
  const cp = Math.cos(p), sp = Math.sin(p);
  return [[0, 0], [W, 0], [W, H], [0, H]].map(([x, y]) => {
    const sx = x - (W / 2 + ox), sy = y - (H / 2 + oy);
    const den = Math.max(D * cp + sy * sp, (D * cp) / 5);
    const s = (D * cp) / den;
    const gx = s * sx, gy = -D * sp + s * (D * sp - sy * cp);
    const east = gx * Math.cos(b) + gy * Math.sin(b), north = -gx * Math.sin(b) + gy * Math.cos(b);
    return [unmercX(cx + east / S), unmercY(clamp(cy - north / S, 0.0001, 0.9999))];
  });
}

const CONTINENTS = {
  'africa': 'Africa', 'áfrica': 'Africa', 'asia': 'Asia', 'ásia': 'Asia', 'europe': 'Europe', 'europa': 'Europe',
  'south america': 'South America', 'américa do sul': 'South America', 'america do sul': 'South America', 'américa del sur': 'South America',
  'north america': 'North America', 'américa do norte': 'North America', 'america do norte': 'North America',
  'oceania': 'Oceania', 'antarctica': 'Antarctica', 'antártida': 'Antarctica',
};
const FIND = (all, q) => {
  const k = String(q).toLowerCase();
  return all.find((f) => { const p = f.properties; return p.iso2?.toLowerCase() === k || p.iso3?.toLowerCase() === k || p.name?.toLowerCase() === k || (p.name_pt || '').toLowerCase() === k; });
};
/** Countries of a continent. Europe leaves Russia out (it would stretch the drawing to the Pacific); Asia takes it in. */
const continent = (all, c) => all.filter((f) => (f.properties.continent === c && !(c === 'Europe' && f.properties.iso3 === 'RUS')) || (c === 'Asia' && f.properties.iso3 === 'RUS'));

// ---- s.locator() --------------------------------------------------------------------------------

/**
 * Locator inset: the country / continent / world as a hairline silhouette, with the camera's view marked
 * (a dot when small, its footprint when large enough to read). Hides itself while the whole region is in view.
 * s.locator({ pos, region, highlight, size, view, label, hide, at, end })
 */
export class LocatorEl extends ScreenEl {
  constructor(scene, o = {}) {
    super(scene, o, { dur: 1.6, pos: 'tr' }, ['region', 'highlight', 'size', 'view', 'label', 'hide'], 's.locator()');
    if (o.size !== undefined && !(typeof o.size === 'number' && o.size >= 40)) throw new Error('s.locator(): size is the drawing\'s longest side in px (a number ≥ 40, default 150)');
    const okRegion = (r) => r == null || typeof r === 'string' || (Array.isArray(r) && r.length) || (r && typeof r === 'object' && (r.type || r.geojson));
    if (!okRegion(o.region)) throw new Error("s.locator(): region must be an ISO code ('BR'), several (['AR', 'CL']), a continent ('South America'), 'world', or a Feature / FeatureCollection / s.place() result");
    if (!okRegion(o.highlight)) throw new Error('s.locator(): highlight takes the same forms as region (codes, a Feature, an s.place() result)');
    this.text = o.label || undefined;
    // the outlines are read asynchronously; Scene.mount awaits `ready` before mounting
    this.ready = data.countries().then((all) => { this.all = all; });
  }

  /** Resolve region / highlight specs into a FeatureCollection (or 'world'). */
  _features(spec, what) {
    const all = this.all;
    if (spec === 'world') return 'world';
    if (typeof spec === 'string') {
      const c = CONTINENTS[spec.toLowerCase()];
      if (c) return { type: 'FeatureCollection', features: continent(all, c) };
      const f = FIND(all, spec);
      if (!f) throw new Error(`s.locator(): ${what} "${spec}" not found. Use ISO codes (BR, BRA), English or Portuguese country names, a continent (${[...new Set(Object.values(CONTINENTS))].join(', ')}) or 'world'`);
      return { type: 'FeatureCollection', features: [f] };
    }
    if (Array.isArray(spec) && spec.every((x) => typeof x === 'string')) return { type: 'FeatureCollection', features: spec.flatMap((x) => this._features(x, what).features || []) };
    try { return toFC(spec); } catch { throw new Error(`s.locator(): cannot read ${what} as a geometry`); }
  }

  /** Default region: the country the camera spends the visible part of the video over (widened to its continent, then the world, while the view is larger than it). */
  _autoRegion(samples) {
    const all = this.all, count = new Map();
    const boxes = all.map((f) => { const b = []; let w = 180, s = 90, e = -180, n = -90; for (const p of polysOf(toFC(f))) for (const q of p[0]) { w = Math.min(w, q[0]); e = Math.max(e, q[0]); s = Math.min(s, q[1]); n = Math.max(n, q[1]); } b.push(w, s, e, n); return b; });
    for (const { st } of samples) {
      const c = [norm(st.center[0], 0), st.center[1]];
      const i = all.findIndex((f, k) => { const b = boxes[k]; return c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3] && inside(c, f); });
      if (i >= 0) count.set(i, (count.get(i) || 0) + 1);
    }
    if (!count.size) return 'world';
    const best = all[[...count.entries()].sort((a, b) => b[1] - a[1])[0][0]];
    // a region the camera is always wider than tells the viewer nothing: step up
    const tooSmall = (fc) => { const pr = this._fit(fc, true); return samples.filter(({ st }) => this._cover(pr, st) > 0.9).length > samples.length * 0.6; };
    let fc = { type: 'FeatureCollection', features: [best] };
    if (!tooSmall(fc)) return fc;
    fc = { type: 'FeatureCollection', features: continent(all, best.properties.continent) };
    return fc.features.length && !tooSmall(fc) ? fc : 'world';
  }

  /**
   * Projection for a region: equirectangular at the region's mean latitude (shapes read right for one
   * country, unlike mercator near the poles), centred on the region's longitude so antimeridian regions
   * (Russia, Fiji) stay in one piece. Keeps the main mass and what lies close to it: a far-flung territory
   * (French Guiana for France) would shrink the drawing to a dot.
   */
  _fit(fc, quick = false) {
    const polys = polysOf(fc);
    if (!polys.length) throw new Error('s.locator(): the region has no polygons');
    const l0 = centreLng(polys.map((p) => { let a = 180, b = -180; for (const q of p[0]) { a = Math.min(a, q[0]); b = Math.max(b, q[0]); } return b - a > 180 ? 180 : (a + b) / 2; }));
    // standard parallel: the area-weighted mean latitude of the polygons
    let wsum = 0, lsum = 0;
    for (const p of polys) { const r = p[0], a = Math.abs(ringArea(r)); let lat = 0; for (const q of r) lat += q[1]; lat /= r.length; wsum += a * Math.cos(lat * D2R); lsum += a * Math.cos(lat * D2R) * lat; }
    const c0 = Math.cos(clamp(wsum ? lsum / wsum : 0, -70, 70) * D2R);
    const proj = (q) => [(norm(q[0], l0) - l0) * c0, -q[1]];
    const P = polys.map((p) => {
      const rings = p.map((r) => r.map(proj));
      let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      for (const [x, y] of rings[0]) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
      return { rings, box: [w, s, e, n], area: Math.abs(ringArea(rings[0])) };
    }).sort((a, b) => b.area - a.area);
    const u = this.scene.overlay.u, size = (this.o.size ?? 150) * u, pad = 3 * u, speck = 5 * u * u;
    const fitK = (B) => (size - 2 * pad) / Math.max(B[2] - B[0], B[3] - B[1], 1e-9);
    // the main mass plus whatever lies close to it, grown outward from the largest polygon
    const chain = (cand) => {
      const B = cand[0].box.slice(), kept = new Set([cand[0]]);
      const near = (b) => { const d = 0.3 * Math.hypot(B[2] - B[0], B[3] - B[1]); return b[0] < B[2] + d && b[2] > B[0] - d && b[1] < B[3] + d && b[3] > B[1] - d; };
      for (let grown = true; grown;) {
        grown = false;
        for (const p of cand) if (!kept.has(p) && near(p.box)) { kept.add(p); grown = true; B[0] = Math.min(B[0], p.box[0]); B[1] = Math.min(B[1], p.box[1]); B[2] = Math.max(B[2], p.box[2]); B[3] = Math.max(B[3], p.box[3]); }
      }
      return B;
    };
    // islands too small to draw at the final scale must not stretch the frame either: refit without them
    let cand = P, B = chain(cand);
    for (let i = 0; i < 4; i++) {
      const k = fitK(B), next = cand.filter((p) => p.area * k * k >= speck);
      if (!next.length || next.length === cand.length) break;
      cand = next; B = chain(cand);
    }
    const pr = { mode: 'flat', l0, box: B, proj };
    if (quick) return pr;
    const k = fitK(B);
    Object.assign(pr, { k, pad, w: (B[2] - B[0]) * k + 2 * pad, h: (B[3] - B[1]) * k + 2 * pad });
    pr.xy = (X, Y) => [(X - B[0]) * k + pad, (Y - B[1]) * k + pad];
    pr.ll = (q) => { const [X, Y] = proj(q); return pr.xy(X, Y); };
    pr.inBox = (b) => b[0] < B[2] + 1e-9 && b[2] > B[0] - 1e-9 && b[1] < B[3] + 1e-9 && b[3] > B[1] - 1e-9;
    pr.polys = P.filter((p) => pr.inBox(p.box));
    return pr;
  }

  /** World: an orthographic disc centred where the camera looks. */
  _globe(center) {
    const u = this.scene.overlay.u, size = (this.o.size ?? 150) * u, pad = 3 * u, R = size / 2 - pad;
    const l0 = center[0] * D2R, p0 = clamp(center[1], -60, 60) * D2R, sp0 = Math.sin(p0), cp0 = Math.cos(p0);
    const pr = { mode: 'ortho', w: size, h: size, R, pad };
    pr.ll = (q) => {
      const l = q[0] * D2R - l0, p = q[1] * D2R, cp = Math.cos(p);
      let x = cp * Math.sin(l), y = cp0 * Math.sin(p) - sp0 * cp * Math.cos(l);
      const c = sp0 * Math.sin(p) + cp0 * cp * Math.cos(l);
      if (c < 0) { const L = Math.hypot(x, y) || 1; x /= L; y /= L; } // the far side folds onto the limb
      const out = [size / 2 + x * R, size / 2 - y * R];
      out.back = c < 0;
      return out;
    };
    return pr;
  }

  /** How much of the region the frame shows at camera state st (0 … 1), from bounding boxes in the inset's plane. */
  _cover(pr, st) {
    const B = pr.box, fp = footprint(this.scene, st).map(pr.proj);
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const [x, Y] of fp) { if (x < w) w = x; if (x > e) e = x; if (Y < s) s = Y; if (Y > n) n = Y; }
    const ix = Math.max(0, Math.min(e, B[2]) - Math.max(w, B[0])), iy = Math.max(0, Math.min(n, B[3]) - Math.max(s, B[1]));
    return (ix * iy) / Math.max(1e-12, (B[2] - B[0]) * (B[3] - B[1]));
  }

  mount() {
    const s = this.scene, o = this.o, u = s.overlay.u, cam = s.camera;
    if (!this.all) throw new Error('s.locator(): outlines not loaded (Scene.mount must await element.ready)');
    const D = s.duration, t1 = Math.min(D, this.end ?? D);
    // camera samples over the element's life (10 per second): region choice and the show / hide timeline
    const samples = [];
    for (let t = 0; t <= D + 1e-9; t += 0.1) samples.push({ t, st: cam.state(t) });
    const life = samples.filter((x) => x.t >= this.at && x.t <= t1);
    let reg = o.region == null ? this._autoRegion(life.length ? life : samples) : this._features(o.region, 'region');
    this.regionName = reg === 'world' ? 'world' : reg.features.length === 1 ? reg.features[0].properties?.name : reg.features.length + ' features';
    let pr;
    if (reg === 'world') {
      // centre the disc on where the camera spends the element's life (mean of the centres, on the circle)
      const L = life.length ? life : samples;
      const lng = centreLng(L.map((x) => x.st.center[0]));
      const lat = L.reduce((a, x) => a + x.st.center[1], 0) / L.length;
      pr = this._globe([lng, lat]);
      reg = { type: 'FeatureCollection', features: this.all };
      pr.polys = polysOf(reg).map((p) => ({ rings: p }));
    } else pr = this._fit(reg);
    this.pr = pr;

    // ---- outlines: project, simplify for the drawing's size, drop specks ----
    const tol = 0.42 * u, speck = 5 * u * u;
    const project = (r) => (pr.mode === 'flat' ? r.map(([X, Y]) => pr.xy(X, Y)) : r.map(pr.ll));
    const rings = [];
    for (const p of pr.polys) {
      p.rings.forEach((r, i) => {
        const q = project(r);
        if (pr.mode === 'ortho' && q.every((v) => v.back)) return;
        const sr = simplify(q, tol);
        if (sr.length < 3 || (Math.abs(ringArea(sr)) < speck && i === 0) || (i > 0 && Math.abs(ringArea(sr)) < speck * 3)) return;
        rings.push(sr);
      });
    }
    rings.sort((a, b) => ringLen(b) - ringLen(a));
    const lead = rings.slice(0, 10), rest = rings.slice(10);
    let hl = '', hlDot = null;
    if (o.highlight != null) {
      const hfc = this._features(o.highlight, 'highlight');
      const hr = [];
      for (const p of polysOf(hfc === 'world' ? { features: [] } : hfc)) for (const r of p) {
        const q = r.map(pr.ll);
        const sr = simplify(q, tol * 0.6);
        if (sr.length >= 3) hr.push(sr);
      }
      const ext = hr.flat();
      if (ext.length) {
        const xs = ext.map((v) => v[0]), ys = ext.map((v) => v[1]);
        if (Math.max(...xs) - Math.min(...xs) < 4 * u && Math.max(...ys) - Math.min(...ys) < 4 * u) hlDot = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
        else hl = pathOf(hr);
      }
    }

    // ---- DOM ----
    const W = pr.w, H = pr.h, all = pathOf(rings);
    const el = h('div', 'b-locator');
    if (o.label) el.classList.add('has-lbl');
    const limb = pr.mode === 'ortho' ? `<circle class="lc-limb" cx="${f1(W / 2)}" cy="${f1(H / 2)}" r="${f1(pr.R)}" pathLength="1"/>` : '';
    el.innerHTML = `<svg class="lc-svg" width="${f1(W)}" height="${f1(H)}" viewBox="0 0 ${f1(W)} ${f1(H)}" overflow="visible">
      <path class="lc-halo" d="${all}"/>
      <path class="lc-fill" d="${all}"/>
      ${limb}
      <g class="lc-lines">${lead.map((r) => `<path d="${pathOf([r])}" pathLength="1"/>`).join('')}${rest.length ? `<path class="lc-rest" d="${pathOf(rest)}"/>` : ''}</g>
      ${hl ? `<path class="lc-hl" d="${hl}"/>` : ''}${hlDot ? `<circle class="lc-hl" cx="${f1(hlDot[0])}" cy="${f1(hlDot[1])}" r="${f1(2.4 * u)}"/>` : ''}
      <g class="lc-mark"><polygon class="lc-fp" points="0,0"/><circle class="lc-ring" r="0"/><circle class="lc-dot" r="${f1(3.1 * u)}"/></g>
    </svg>`;
    const svg = el.firstChild;
    this.plate = h('div', 'b-loc-plate'); el.insertBefore(this.plate, svg);
    this.n = {
      halo: svg.querySelector('.lc-halo'), fill: svg.querySelector('.lc-fill'), limb: svg.querySelector('.lc-limb'),
      lines: [...svg.querySelectorAll('.lc-lines > path:not(.lc-rest)')], rest: svg.querySelector('.lc-rest'),
      hl: svg.querySelector('.lc-hl'), mark: svg.querySelector('.lc-mark'), fp: svg.querySelector('.lc-fp'), ring: svg.querySelector('.lc-ring'), dot: svg.querySelector('.lc-dot'),
    };
    if (o.view === false) this.n.mark.style.display = 'none';
    if (o.label) this.lbl = h('div', 'b-loc-lbl', el, o.label);
    this.place(el);

    // ---- when it shows: a Schmitt trigger on how much of the region is in view, run once over the
    // camera's whole timeline (so it is still a pure function of t); flickers shorter than 1 s are ignored
    const hide = o.hide !== false && pr.mode === 'flat';
    const on = [];
    let state = true;
    for (const x of samples) {
      if (hide) { const c = this._cover(pr, x.st); if (state && c > 0.86) state = false; else if (!state && c < 0.6) state = true; }
      on.push(state);
    }
    let sw = [];
    for (let i = 1; i < on.length; i++) if (on[i] !== on[i - 1]) sw.push({ t: samples[i].t, on: on[i] });
    for (let i = 0; i < sw.length - 1;) { if (sw[i + 1].t - sw[i].t < 1) sw.splice(i, 2); else i++; }
    for (let i = 1; i < sw.length;) { if (sw[i].on === sw[i - 1].on) sw.splice(i, 1); else i++; }
    const s0 = sw.length ? !sw[0].on : on[0];
    this.sw = sw;
    this.s0 = s0;
    // the entrance plays the first time it is wanted, not at `at` if the region is still all in view then
    let e0 = null;
    if (this._onAt(this.at)) e0 = this.at;
    else { const n = sw.find((x) => x.on && x.t >= this.at && x.t < t1); if (n) e0 = n.t; }
    this.e0 = e0;
    if (e0 === null) s.warn(`s.locator(): the whole region (${this.regionName}) is in view for the locator's whole life, so it never shows — pass a larger region or hide: false`);
  }
  /** Is the inset wanted at time t (hysteresis already applied)? */
  _onAt(t) { let v = this.s0; for (const x of this.sw) if (t >= x.t) v = x.on; return v; }
  /** 0..1: fades over 0.7 s after each switch. */
  _want(t) {
    let v = this.s0 ? 1 : 0;
    for (const x of this.sw) if (t >= x.t) { const q = inOut(prog(t, x.t, 0.7)); v = x.on ? Math.max(v * (1 - q), q) : v * (1 - q); }
    return v;
  }
  update(t) {
    const el = this.el;
    const out = this.pout(t);
    const vis = this.e0 === null || t < this.e0 || (this.end !== null && t >= this.end + this.outDur) ? 0 : this._want(t) * (1 - inOut(out));
    if (vis <= 0.002) { setS(el, 'display', 'none'); return; }
    setS(el, 'display', '');
    setS(el, 'opacity', vis.toFixed(3));
    const P = prog(t, this.e0, this.dur), n = this.n, u = this.scene.overlay.u;
    // 1 · the outline traces itself, 2 · the land fills in faintly, 3 · the highlight lights, 4 · the mark lands
    const pd = inOut(clamp(P / 0.62));
    const dash = pd >= 1 ? 'none' : '1 1', off = (1 - pd).toFixed(4);
    for (const p of n.lines) { setA(p, 'stroke-dasharray', dash); setA(p, 'stroke-dashoffset', pd >= 1 ? '0' : off); }
    if (n.limb) { setA(n.limb, 'stroke-dasharray', dash); setA(n.limb, 'stroke-dashoffset', pd >= 1 ? '0' : off); }
    if (n.rest) setS(n.rest, 'opacity', smooth(clamp((P - 0.25) / 0.4)).toFixed(3));
    const fill = smooth(clamp((P - 0.3) / 0.45)).toFixed(3);
    setS(n.fill, 'opacity', fill);
    setS(n.halo, 'opacity', fill);
    setS(this.plate, 'opacity', smooth(clamp(P / 0.5)).toFixed(3));
    if (n.hl) setS(n.hl, 'opacity', smooth(clamp((P - 0.5) / 0.35)).toFixed(3));
    if (this.lbl) { const q = soft(clamp((P - 0.4) / 0.45)); setS(this.lbl, 'opacity', (0.6 * q).toFixed(3)); setS(this.lbl, 'transform', q < 1 ? `translateY(${((1 - q) * -0.4).toFixed(4)}em)` : ''); }
    if (this.o.view === false) return;
    const m = clamp((P - 0.62) / 0.38), land = expo(m);
    if (m <= 0) { setS(n.mark, 'opacity', '0'); return; }
    setS(n.mark, 'opacity', '1');
    // the camera's view, this frame
    const pr = this.pr, st = this.scene.camera.state(t);
    const c = pr.ll([st.center[0], st.center[1]]);
    const fp = footprint(this.scene, st).map(pr.ll);
    const xs = fp.map((q) => q[0]), ys = fp.map((q) => q[1]);
    const big = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const k = smooth(clamp((big - 9 * u) / (9 * u))); // footprint once it is ~2 dots wide, a dot below
    setA(n.fp, 'points', fp.map((q) => f1(q[0]) + ',' + f1(q[1])).join(' '));
    setS(n.fp, 'opacity', (k * land).toFixed(3));
    setA(n.dot, 'cx', f1(c[0])); setA(n.dot, 'cy', f1(c[1]));
    setA(n.ring, 'cx', f1(c[0])); setA(n.ring, 'cy', f1(c[1]));
    setS(n.dot, 'opacity', (1 - k).toFixed(3));
    setA(n.dot, 'transform', land < 1 ? `translate(${f1(c[0])} ${f1(c[1])}) scale(${land.toFixed(3)}) translate(${f1(-c[0])} ${f1(-c[1])})` : '');
    // one ring goes out as the mark lands, the only flourish
    const q = clamp((t - this.e0 - this.dur * 0.62) / 1.1);
    setA(n.ring, 'r', f1((3 + q * 13) * u));
    setS(n.ring, 'opacity', q > 0 && q < 1 ? ((1 - q) ** 1.5 * 0.9 * (1 - k)).toFixed(3) : '0');
  }
}

// ---- s.ramp() -----------------------------------------------------------------------------------

const SCALES = ['linear', 'sqrt', 'log'];
/** Nice round values inside [lo, hi] for a scale, about `n` of them. */
export function niceTicks(lo, hi, scale, n = 4) {
  if (!(hi > lo)) return [lo];
  if (scale === 'log' && lo > 0) {
    const a = Math.floor(Math.log10(lo)), b = Math.ceil(Math.log10(hi));
    const sets = [[1], [1, 3], [1, 2, 5], [1, 2, 3, 5], [1, 2, 3, 4, 5, 6, 7, 8, 9]];
    const gen = (m, every = 1) => { const out = []; for (let e = a; e <= b; e++) if ((e - a) % every === 0) for (const k of m) { const v = k * 10 ** e; if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9)) out.push(+v.toPrecision(6)); } return out; };
    let best = gen([1]);
    for (let every = 2; best.length > n + 1; every++) best = gen([1], every);
    for (const m of sets) { const c = gen(m); if (c.length <= n + 1 && c.length >= best.length) best = c; }
    if (best.length >= 2) return best;
  }
  const lin = (span) => { const raw = span / Math.max(1, n), p = 10 ** Math.floor(Math.log10(raw)), r = raw / p; return (r < 1.5 ? 1 : r < 3.5 ? 2 : r < 7.5 ? 5 : 10) * p; };
  const step = lin(hi - lo), out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(12));
  if (out.length >= 2) return out;
  const r2 = (v) => +v.toPrecision(2);
  return [r2(lo), r2(hi)];
}

/**
 * Gradient legend for a colour scale: a thin bar in the scale's real colours, hairline ticks at nice
 * round values, an optional label line, and an optional caret that slides to a value.
 * s.ramp(choropleth | { colors, domain, scale }, { pos, unit, label, ticks, width, format, marker, at })
 */
export class RampEl extends ScreenEl {
  constructor(scene, source, o = {}) {
    super(scene, o, { dur: 1.2, pos: 'bl' }, ['unit', 'label', 'ticks', 'format', 'marker'], 's.ramp()');
    this.ownWidth = true;
    const th = scene.theme;
    let colors, domain, scale;
    if (source instanceof ChoroplethEl) {
      const so = source.o, vals = source.features.map((f) => f.properties._v).filter(Number.isFinite);
      // the map shows the colours at the layer's fill opacity over the background: so does the bar
      const fill = so.fill ?? 1;
      colors = so.colors.map((c) => { try { return mix(th.bg, c, fill); } catch { return c; } });
      domain = so.domain || [Math.min(...vals), Math.max(...vals)];
      scale = so.scale || 'linear';
      this.source = source;
      if (o.at === undefined) this.at = source.at;
      if (o.dur === undefined) this.dur = clamp(source.dur * 0.9, 0.9, 3.2);
    } else if (source && typeof source === 'object' && Array.isArray(source.colors)) {
      ({ colors } = source);
      scale = source.scale || 'linear';
      domain = source.domain;
      if (!Array.isArray(domain) || domain.length !== 2 || !domain.every(Number.isFinite)) throw new Error('s.ramp({ colors, domain, scale }): domain must be [min, max] numbers');
    } else throw new Error('s.ramp(source, options): source must be a choropleth from s.choropleth() or { colors: [low, …, high], domain: [min, max], scale }');
    if (!Array.isArray(colors) || colors.length < 2) throw new Error('s.ramp(): colors must be an array of 2+ colours (low → high)');
    if (!SCALES.includes(scale)) throw new Error(`s.ramp(): unknown scale "${scale}". Valid: ${SCALES.join(', ')}`);
    if (scale === 'log' && !(domain[0] > 0)) throw new Error('s.ramp(): a log scale needs a domain above 0');
    if (o.ticks !== undefined && !(Array.isArray(o.ticks) ? o.ticks.every(Number.isFinite) : o.ticks >= 0)) throw new Error('s.ramp(): ticks is a count (default 4, 0 for none) or an array of values');
    if (o.format !== undefined && typeof o.format !== 'function') throw new Error('s.ramp(): format must be (value) => string');
    Object.assign(this, { colors, domain, scale });
    const f = scale === 'log' ? (v) => Math.log10(Math.max(1e-12, v)) : scale === 'sqrt' ? (v) => Math.sqrt(Math.max(0, v)) : (v) => v;
    const a = f(domain[0]), b = f(domain[1]);
    /** value → 0..1 along the bar (exactly the map's scale) */
    this.x = (v) => (b === a ? 1 : clamp((f(v) - a) / (b - a)));
    this.text = o.label || undefined;
    this.points = [];
    if (o.marker != null) this.point(o.marker, { at: this.at + this.dur });
  }
  /** Slide the caret to a value at time `at` (null hides it): ramp.point(44.4e6, { at: 6 }).point(636707, { at: 9 }). */
  point(value, o = {}) {
    if (value !== null && !Number.isFinite(value)) throw new Error('ramp.point(value, { at, dur }): value must be a number (or null to hide the caret)');
    this.points.push({ v: value, at: o.at ?? this.scene.t, dur: o.dur ?? 0.9 });
    this.points.sort((p, q) => p.at - q.at);
    return this;
  }
  mount() {
    const o = this.o, u = this.scene.overlay.u, [lo, hi] = this.domain;
    const W = (this.W = (o.width ?? 260) * u);
    const el = h('div', 'b-ramp');
    if (o.label || o.unit) {
      this.lbl = h('div', 'b-rp-lbl', el);
      if (o.label) h('span', 'b-rp-name', this.lbl, o.label);
      if (o.unit) h('span', 'b-rp-unit', this.lbl, o.unit);
    }
    const plot = (this.plot = h('div', 'b-rp-plot', el));
    plot.style.width = W + 'px';
    this.bar = h('div', 'b-rp-bar', plot);
    this.bar.style.background = `linear-gradient(90deg, ${this.colors.join(', ')})`;
    // as many nice ticks as asked for, fewer if they would sit closer than a label's width
    const roomy = (vs) => vs.every((v, i) => !i || (this.x(v) - this.x(vs[i - 1])) * W >= 64 * u);
    let vals = Array.isArray(o.ticks) ? o.ticks.filter((v) => v >= lo && v <= hi) : [];
    if (!Array.isArray(o.ticks) && o.ticks !== 0) for (let n = o.ticks ?? 4; n >= 1; n--) { vals = niceTicks(lo, hi, this.scale, n); if (roomy(vals)) break; }
    const big = Math.max(...vals.map(Math.abs), 0);
    const step = vals.length > 1 ? Math.min(...vals.slice(1).map((v, i) => v - vals[i])) : big;
    const dec = big >= 1e5 ? 0 : clamp(-Math.floor(Math.log10(step || 1)), 0, 3);
    const nf = new Intl.NumberFormat(this.scene.cfg.locale, big >= 1e5 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: dec });
    const fmt = o.format || ((v) => nf.format(v));
    this.ticks = vals.map((v) => {
      const x = this.x(v), tk = h('div', 'b-rp-tick', plot);
      tk.style.left = (x * 100).toFixed(3) + '%';
      const line = h('i', null, tk), lab = h('span', 'b-rp-val', tk, fmt(v));
      return { v, x, tk, line, lab };
    });
    this.caret = h('div', 'b-rp-caret', plot);
    this.caret.style.display = this.points.length ? '' : 'none';
    this.place(el);
    el.style.maxWidth = 'none';
  }
  /** Tick labels that would touch drop out (the ends are kept first); measured once, after fonts load. */
  _lay() {
    this._laid = true;
    const W = this.W, gap = 12 * this.scene.overlay.u;
    const shown = [];
    for (const k of this.ticks) {
      const w = k.lab.offsetWidth;
      // a label overhanging the bar's end is pulled in to end flush with it
      const x0 = clamp(k.x * W - w / 2, Math.min(0, k.x * W), Math.max(W - w, k.x * W - w));
      k.lab.style.transform = `translateX(${px(x0 - k.x * W)})`;
      k.box = [x0, x0 + w];
      if (!shown.length || k.box[0] >= shown[shown.length - 1].box[1] + gap) shown.push(k);
    }
    // the top of the scale matters more than the tick before it
    const last = this.ticks[this.ticks.length - 1];
    if (last && !shown.includes(last) && shown.length > 1 && last.box[0] >= shown[shown.length - 2].box[1] + gap) shown.splice(shown.length - 1, 1, last);
    for (const k of this.ticks) if (!shown.includes(k)) k.lab.style.display = 'none';
  }
  /** Caret position (0..1) and presence at time t. */
  _caret(t) {
    const P = this.points;
    if (!P.length || t < P[0].at) return null;
    let x = null, a = 0;
    for (const p of P) {
      if (t < p.at) break;
      const q = inOut(prog(t, p.at, p.dur));
      const nx = p.v === null ? x : this.x(p.v);
      if (x === null) { x = nx; a = p.v === null ? 0 : q; continue; }
      if (p.v === null) a = a * (1 - q);
      else if (a <= 0.001) { x = nx; a = q; }
      else { x = lerp(x, nx, q); a = Math.max(a, q); }
    }
    return x === null ? null : { x, a };
  }
  update(t) {
    if (!this.show(t)) return;
    if (!this._laid) this._lay();
    const u = this.scene.overlay.u;
    // the bar wipes in low → high (in step with the choropleth's reveal), the ticks settle as it passes them
    const r = getEase('inOutSine')(prog(t, this.at, this.dur));
    setS(this.bar, 'clipPath', r < 1 ? `inset(0 ${((1 - r) * 100).toFixed(2)}% 0 0)` : '');
    if (this.lbl) { const q = soft(prog(t, this.at, 0.7)); setS(this.lbl, 'opacity', q.toFixed(3)); setS(this.lbl, 'transform', q < 1 ? `translateY(${((1 - q) * 0.4).toFixed(4)}em)` : ''); }
    for (const k of this.ticks) {
      const q = soft(prog(t, this.at + this.dur * k.x + 0.12, 0.55));
      setS(k.tk, 'opacity', q.toFixed(3));
      setS(k.line, 'transform', q < 1 ? `scaleY(${q.toFixed(3)})` : '');
      setS(k.lab, 'translate', q < 1 ? `0 ${px((1 - q) * -5 * u)}` : '');
    }
    const c = this._caret(t);
    if (c) {
      setS(this.caret, 'left', (c.x * 100).toFixed(3) + '%');
      setS(this.caret, 'opacity', c.a.toFixed(3));
      setS(this.caret, 'transform', c.a < 1 ? `translate(-50%, ${px((1 - c.a) * -6 * u)})` : 'translate(-50%, 0)');
    } else if (this.points.length) setS(this.caret, 'opacity', '0');
    this.el.style.opacity = (1 - inOut(this.pout(t))).toFixed(3);
  }
}

export { footprint };
