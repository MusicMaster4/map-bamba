// The look: optional finishing passes on the composed frame, and transitions over camera cuts.
// Everything here must cost nothing when it is not asked for: postMap / postFrame return on one branch
// unless a pass was switched on in config.post or a s.transition() needs the canvas.
import { Timed } from './layers.js';
import { ease as getEase, prog, clamp, check } from './ease.js';
import { rgba, parse } from './color.js';
import { h, smooth, isLngLat } from './overlay.js';

const POST_KEYS = ['vignette', 'grain', 'grainMotion', 'bloom', 'haze', 'tiltShift', 'grade', 'letterbox', 'halation'];

// ---- grades ---------------------------------------------------------------------------------
// A colourist's finishing touch, not a filter: split = [shadows, highlights]. The shadow colour is
// screened (lifts the blacks toward its hue, barely touches the brights), the highlight colour is
// multiplied (leans the brights, barely touches the blacks). saturation < 1 is a 'saturation' blend
// with grey; saturation > 1 and contrast ≠ 1 need one filtered copy of the frame (≈ +0.5 ms).
// Values are tiny on purpose: on a dark map a screen of #000004 already moves the blacks by ~4 levels of
// blue, which reads clearly; the presets lean a palette by 2–5 %, never repaint it.
export const GRADES = {
  warm: { split: ['#040201', '#fff9f1'], saturation: 1.03 },
  cool: { split: ['#010204', '#f5f8ff'], saturation: 0.97 },
  dusk: { split: ['#020106', '#fff7ef'], saturation: 0.96 },
  bleach: { split: ['#020202', '#fdfdfb'], saturation: 0.8, contrast: 1.06 },
  neutral: {},
};
const GRADE_KEYS = ['base', 'amount', 'split', 'saturation', 'contrast', 'lift'];

function resolveGrade(g) {
  if (typeof g === 'string') g = { base: g };
  if (!g || typeof g !== 'object') throw new Error(`config.post.grade: a name (${Object.keys(GRADES).join(', ')}) or { ${GRADE_KEYS.join(', ')} }`);
  check(g, GRADE_KEYS, 'config.post.grade', false);
  const base = g.base ? GRADES[g.base] : {};
  if (!base) throw new Error(`Unknown grade "${g.base}". Valid: ${Object.keys(GRADES).join(', ')}`);
  const k = g.amount ?? 1;
  const mixTo = (col, to) => { const a = parse(col), b = to; return a.slice(0, 3).map((v, i) => Math.round(b + (v - b) * k)); };
  const split = g.split ?? base.split;
  if (split && !(Array.isArray(split) && split.length === 2)) throw new Error('config.post.grade.split: [shadowsColor, highlightsColor]');
  const out = {
    shadows: split && split[0] ? mixTo(split[0], 0) : null,
    highlights: split && split[1] ? mixTo(split[1], 255) : null,
    saturation: 1 + ((g.saturation ?? base.saturation ?? 1) - 1) * k,
    contrast: 1 + ((g.contrast ?? base.contrast ?? 1) - 1) * k,
    lift: (g.lift ?? 0) * k,
  };
  const css = (c) => `rgb(${c.join(',')})`;
  if (out.shadows) out.shadows = out.shadows.some((v) => v > 0) ? css(out.shadows) : null;
  if (out.highlights) out.highlights = out.highlights.some((v) => v < 255) ? css(out.highlights) : null;
  if (out.lift > 0) { const v = Math.round(clamp(out.lift) * 255); out.liftCss = `rgb(${v},${v},${v})`; }
  const f = [];
  if (out.contrast !== 1) f.push(`contrast(${out.contrast.toFixed(3)})`);
  if (out.saturation > 1) f.push(`saturate(${out.saturation.toFixed(3)})`);
  out.filter = f.length ? f.join(' ') : null;
  out.desat = out.saturation < 1 ? 1 - out.saturation : 0;
  return out;
}

function grade(c, w, hh, g) {
  if (g.filter) { c.filter = g.filter; c.drawImage(c.canvas, 0, 0); c.filter = 'none'; }
  if (g.desat > 0) { c.globalCompositeOperation = 'saturation'; c.globalAlpha = g.desat; c.fillStyle = '#808080'; c.fillRect(0, 0, w, hh); c.globalAlpha = 1; }
  if (g.liftCss) { c.globalCompositeOperation = 'screen'; c.fillStyle = g.liftCss; c.fillRect(0, 0, w, hh); }
  if (g.shadows) { c.globalCompositeOperation = 'screen'; c.fillStyle = g.shadows; c.fillRect(0, 0, w, hh); }
  if (g.highlights) { c.globalCompositeOperation = 'multiply'; c.fillStyle = g.highlights; c.fillRect(0, 0, w, hh); }
  c.globalCompositeOperation = 'source-over';
}

// ---- small canvases -------------------------------------------------------------------------
const mk = (W, H, alpha = true) => { const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(W)); cv.height = Math.max(1, Math.round(H)); const x = cv.getContext('2d', { alpha }); x.imageSmoothingQuality = 'high'; return x; };

// ---- tilt-shift ------------------------------------------------------------------------------
// Two blur levels (quarter and eighth resolution) each masked by a vertical gradient that grows with the
// distance from the focus band, so the softness rises smoothly toward the top and bottom of the frame.
// The source is padded with a stretched copy of itself so the blur does not pull transparency in at the edges.
const TILT_KEYS = ['amount', 'focus', 'band', 'pitch'];
function resolveTilt(v) {
  const o = typeof v === 'number' ? { amount: v } : v === true ? {} : v;
  if (!o || typeof o !== 'object') throw new Error('config.post.tiltShift: 0..1 or { amount, focus, band, pitch }');
  check(o, TILT_KEYS, 'config.post.tiltShift', false);
  return { amount: o.amount ?? 0.6, focus: o.focus ?? 0.55, band: o.band ?? 0.3, pitch: o.pitch ?? true };
}

function tiltSetup(ts, w, hh) {
  const qw = Math.round(w / 4), qh = Math.round(hh / 4), p = 8;
  ts.p = p;
  ts.S = mk(qw + 2 * p, qh + 2 * p);
  ts.S.imageSmoothingQuality = 'medium'; // blurred next: a mipmapped downscale (no shimmer) without the cost of 'high'
  ts.A = mk(qw, qh);
  ts.B = mk(Math.round(w / 8), Math.round(hh / 8));
  // masks: d = distance from the band's edge in frame heights (more room above the band than below in a
  // pitched view, so the far city goes softest)
  const mask = (ctx, f) => {
    const H = ctx.canvas.height, g = ctx.createLinearGradient(0, 0, 0, H);
    for (let i = 0; i <= 32; i++) { const y = i / 32, d = Math.max(0, Math.abs(y - ts.focus) - ts.band / 2); g.addColorStop(y, `rgba(0,0,0,${f(d).toFixed(4)})`); }
    return g;
  };
  ts.gA = mask(ts.A, (d) => smooth(clamp(d / 0.2)));
  ts.gB = mask(ts.B, (d) => smooth(clamp((d - 0.06) / 0.32)));
}

function tiltShift(ov, c, w, hh, ts) {
  const pitch = ov.scene.map?.getPitch?.() ?? 0;
  const k = ts.amount * (ts.pitch ? smooth(clamp((pitch - 8) / 42)) : 1);
  if (k < 0.01) return;
  if (!ts.S) tiltSetup(ts, w, hh);
  const { S, A, B, p } = ts, SW = S.canvas.width, SH = S.canvas.height;
  // one read of the full frame; the padding is then filled from the small copy itself
  S.globalCompositeOperation = 'copy';
  S.drawImage(c.canvas, p, p, SW - 2 * p, SH - 2 * p);
  S.globalCompositeOperation = 'destination-over';
  S.drawImage(S.canvas, p, p, SW - 2 * p, SH - 2 * p, 0, 0, SW, SH);
  const r = w / 1920; // radii below are in quarter / eighth px at 1080p
  A.globalCompositeOperation = 'copy';
  A.filter = `blur(${(2.2 * k * r).toFixed(2)}px)`;
  A.drawImage(S.canvas, -p, -p);
  A.filter = 'none';
  A.globalCompositeOperation = 'destination-in';
  A.fillStyle = ts.gA; A.fillRect(0, 0, A.canvas.width, A.canvas.height);
  B.globalCompositeOperation = 'copy';
  B.filter = `blur(${(3.2 * k * r).toFixed(2)}px)`;
  B.drawImage(S.canvas, -p / 2, -p / 2, SW / 2, SH / 2);
  B.filter = 'none';
  B.globalCompositeOperation = 'destination-in';
  B.fillStyle = ts.gB; B.fillRect(0, 0, B.canvas.width, B.canvas.height);
  c.globalAlpha = smooth(clamp(k * 2.5));
  c.imageSmoothingQuality = 'high';
  c.drawImage(A.canvas, 0, 0, w, hh);
  c.drawImage(B.canvas, 0, 0, w, hh);
  c.globalAlpha = 1;
}

// ---- halation --------------------------------------------------------------------------------
// Film's red fringe around the brightest strokes: a hard threshold at quarter size, tinted red-orange,
// blurred tight and screened on. Unlike bloom it is narrow and warm, and only the very brightest pass.
function halation(ov, c, mapCanvas, w, hh, a) {
  const hl = (ov._post.hal ??= { T: mk(w / 4, hh / 4, false), G: mk(w / 4, hh / 4, false) });
  const T = hl.T, G = hl.G, W = T.canvas.width, H = T.canvas.height;
  T.globalCompositeOperation = 'source-over';
  T.filter = 'grayscale(1) brightness(0.8) contrast(5)';
  T.drawImage(mapCanvas, 0, 0, W, H);
  T.filter = 'none';
  T.globalCompositeOperation = 'multiply';
  T.fillStyle = '#ff5a26'; T.fillRect(0, 0, W, H);
  G.filter = `blur(${(1.6 * w / 1920).toFixed(2)}px)`;
  G.drawImage(T.canvas, 0, 0);
  G.filter = 'none';
  c.globalCompositeOperation = 'screen';
  c.globalAlpha = clamp(a);
  c.drawImage(G.canvas, 0, 0, w, hh);
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
}

// ---- hooks -----------------------------------------------------------------------------------
/** Called once from Overlay.finish(): `post` is the resolved config.post object. Add DOM / precompute here. */
export function postSetup(ov, post) {
  check(post, POST_KEYS, 'config.post', false);
  const W = ov.scene.width, H = ov.scene.height;
  const P = {};
  if (post.tiltShift) { const ts = resolveTilt(post.tiltShift); if (ts.amount > 0) P.tilt = ts; }
  if (post.grade) P.grade = resolveGrade(post.grade);
  if (post.halation > 0) P.halation = post.halation;
  if (Object.keys(P).length) ov._post = P; // postMap only does work when this is set
  // transitions go above vignette, grain and credit, below the letterbox bars
  if (ov.trans) ov.post.appendChild(ov.trans);
  if (post.letterbox) {
    const lb = typeof post.letterbox === 'object' ? post.letterbox : { ratio: post.letterbox === true ? 2.39 : post.letterbox };
    check(lb, ['ratio', 'color'], 'config.post.letterbox', false);
    const ratio = lb.ratio ?? 2.39;
    if (!(ratio > 0)) throw new Error('config.post.letterbox: an aspect ratio > 0, e.g. 2.39 (or { ratio, color })');
    const bar = (H - W / ratio) / 2;
    if (bar < 1) ov.scene.warn(`config.post.letterbox ${ratio}: the frame (${W}×${H}) is already that wide; no bars`);
    else {
      ov.root.classList.add('lb');
      ov.root.style.setProperty('--lb', bar.toFixed(2) + 'px');
      for (const side of ['t', 'b']) { const e = h('div', 'lb-bar lb-' + side, ov.post); if (lb.color) e.style.background = lb.color; }
      ov.letterbox = { bar, color: lb.color || '#000' };
      ov.picture = [0, bar, W, H - bar]; // the visible picture, stage px (for checks)
    }
  }
}

/** Called per frame after the map (and bloom) are in the compositing canvas, before the overlay is drawn on top. */
export function postMap(ov, c, mapCanvas, w, hh, t) {
  const P = ov._post;
  if (!P) return;
  if (P.tilt) tiltShift(ov, c, w, hh, P.tilt);
  if (P.halation) halation(ov, c, mapCanvas, w, hh, P.halation);
  if (P.grade) grade(c, w, hh, P.grade);
}

/** Called per frame after the overlay is drawn (the whole frame is in the canvas), before config.fade. */
export function postFrame(ov, c, w, hh, t) {
  const blurs = ov._blurTrans;
  if (!blurs) return;
  let drew = false;
  for (const tr of blurs) drew = tr.blur(c, w, hh, t) || drew;
  // the bars are part of the frame, not of the picture: keep them over the defocus
  if (drew && ov.letterbox) { const b = (ov.letterbox.bar * w) / ov.scene.width; c.fillStyle = ov.letterbox.color; c.fillRect(0, 0, w, b); c.fillRect(0, hh - b, w, b); }
}

// ---- transitions -----------------------------------------------------------------------------
const KINDS = ['dip', 'wipe', 'iris', 'blur'];
const DIRS = { right: 90, left: 270, down: 180, up: 0 };

/**
 * A transition laid over a camera cut: s.transition({ at, dur, kind, color, ease, hold, dir, feather, on, next })
 * `at` is the cut; the transition covers in over [at − dur/2, at − hold/2], is fully closed through the cut,
 * and opens over [at + hold/2, at + dur/2]. As an element: el.at = at − dur/2, el.end = at + dur/2, el.cut = at.
 */
export class TransitionEl extends Timed {
  constructor(scene, o = {}) {
    check(o, ['at', 'dur', 'ease', 'kind', 'color', 'hold', 'dir', 'feather', 'on', 'next', 'strength'], 's.transition()', false);
    if (typeof o.at !== 'number') throw new Error('s.transition({ at, dur, kind }): `at` (the moment of the cut, in s) is required');
    const kind = o.kind ?? 'dip';
    if (!KINDS.includes(kind)) throw new Error(`Unknown transition kind "${kind}". Valid: ${KINDS.join(', ')}`);
    const dur = o.dur ?? (kind === 'dip' ? 0.9 : kind === 'blur' ? 1 : 1.1);
    if (!(dur > 0)) throw new Error('s.transition(): dur must be > 0');
    super(scene, { at: o.at - dur / 2, dur: dur / 2, end: o.at + dur / 2, outDur: 0 }, {});
    this.kind = kind;
    this.cut = o.at;
    this.total = dur;
    this.hold = clamp(o.hold ?? (kind === 'dip' ? 0.08 : 0), 0, dur * 0.8);
    this.curve = getEase(o.ease || 'inOutCubic');
    if (o.dir !== undefined && !(o.dir in DIRS) && typeof o.dir !== 'number') throw new Error(`s.transition(): dir must be ${Object.keys(DIRS).join(', ')} or an angle in degrees`);
    for (const k of ['on', 'next']) if (o[k] !== undefined && !isLngLat(o[k])) throw new Error(`s.transition(): ${k} must be [lng, lat]`);
    this.o = { color: scene.theme.bg, dir: 'right', feather: kind === 'iris' ? 0.015 : 0.14, strength: 1, ...o };
  }
  /** Signed coverage at t: 0 open, 1 fully closed; phase -1 closing (before the cut), +1 opening. */
  cover(t) {
    const a = this.cut - this.total / 2, ramp = (this.total - this.hold) / 2;
    if (t < a || t >= this.cut + this.total / 2) return [0, 0];
    if (t < this.cut) return [this.curve(clamp((t - a) / ramp)), -1];
    return [1 - this.curve(clamp((t - this.cut - this.hold / 2) / ramp)), 1];
  }
  mount() {
    const ov = this.scene.overlay;
    ov.trans ??= h('div', 'b-trans-layer', ov.post);
    this.el = h('div', 'b-trans', ov.trans);
    this.el.style.display = 'none';
    // blur needs the compositing canvas; without it (screenshot capture) it falls back to a dip
    this.canvasBlur = this.kind === 'blur' && !!ov.comp;
    if (this.canvasBlur) (ov._blurTrans ??= []).push(this);
    if (this.kind === 'dip' || this.kind === 'blur') this.el.style.background = this.o.color;
  }
  update(t) {
    const [a, ph] = this.cover(t), e = this.el, s = this.scene, W = s.width, H = s.height, o = this.o;
    if (a <= 0.0005) { if (e.style.display !== 'none') e.style.display = 'none'; return; }
    e.style.display = '';
    if (this.kind === 'dip') { e.style.background = o.color; e.style.opacity = a.toFixed(4); return; }
    if (this.kind === 'blur') { e.style.opacity = (this.canvasBlur ? 0.22 * a * a : a).toFixed(4); return; }
    e.style.opacity = '';
    const col = o.color, F = clamp(o.feather, 0.001, 1);
    // eased feather: 6 stops of a smoothstep, so the soft edge has no visible start or end
    const edge = (pos, flip) => [0, 0.2, 0.4, 0.6, 0.8, 1].map((q) => `${rgba(col, +(flip ? 1 - smooth(q) : smooth(q)).toFixed(4))} ${(pos + q * F * 100).toFixed(3)}%`);
    if (this.kind === 'wipe') {
      // one band of colour travels across: its leading edge covers the old shot, its trailing edge
      // uncovers the new one, both moving the same way (a push through the cut)
      const ang = typeof o.dir === 'number' ? o.dir : DIRS[o.dir];
      const span = 100 + F * 100; // the soft edge starts fully off-frame and ends fully on
      const lead = -F * 100 + a * span, trail = -F * 100 + (1 - a) * span;
      // only the edge's stops: before the first and after the last the gradient holds their colours
      const st = ph < 0 ? edge(lead, true) : edge(trail, false);
      e.style.background = `linear-gradient(${ang}deg, ${st.join(', ')})`;
      return;
    }
    // iris: closes on `on` (or the centre) before the cut, opens on `next` after it
    const tgt = ph < 0 ? o.on : o.next ?? o.on;
    let x = W / 2, y = H / 2;
    if (tgt) { const p = s.project(tgt); if (p.visible) { x = p.x; y = p.y; } }
    const R = Math.max(Math.hypot(x, y), Math.hypot(W - x, y), Math.hypot(x, H - y), Math.hypot(W - x, H - y));
    const Fp = F * Math.hypot(W, H), r = (1 - a) * (R + Fp) - Fp * 0.5;
    const st = [0, 0.2, 0.4, 0.6, 0.8, 1].map((q) => `${rgba(col, +smooth(q).toFixed(4))} ${Math.max(0, r + q * Fp).toFixed(1)}px`);
    e.style.background = `radial-gradient(circle at ${x.toFixed(1)}px ${y.toFixed(1)}px, ${rgba(col, 0)} 0px, ${st.join(', ')})`;
  }
  /** Canvas defocus through the cut (postFrame). Returns true if it drew. */
  blur(c, w, hh, t) {
    const [a] = this.cover(t);
    if (a <= 0.002) return false;
    const ov = this.scene.overlay;
    const Q = (ov._blurQ ??= mk(w / 4, hh / 4, false)), QW = Q.canvas.width, QH = Q.canvas.height;
    const p = 10, S = (ov._blurS ??= mk(QW + 2 * p, QH + 2 * p, false));
    S.drawImage(c.canvas, 0, 0, S.canvas.width, S.canvas.height);
    S.drawImage(c.canvas, p, p, QW, QH);
    Q.filter = `blur(${(a * 7 * this.o.strength * (w / 1920)).toFixed(2)}px)`;
    Q.drawImage(S.canvas, -p, -p);
    Q.filter = 'none';
    c.globalAlpha = smooth(clamp(a * 2.2));
    c.imageSmoothingQuality = 'high';
    c.drawImage(Q.canvas, 0, 0, w, hh);
    c.globalAlpha = 1;
    return true;
  }
}
