// Camera: a pure function of time. Moves are declared up front; state(t) folds them.
//
// How a frame's camera is computed (all of it depends on t only, never on what was evaluated before):
// 1. _raw(t) folds the segments in start order. Each move blends from the LIVE state of the moves
//    before it (not a frozen snapshot), so a move that starts while another is still running takes
//    over without a jolt. Relative values ('+40') and fly paths are still resolved from the snapshot
//    at the move's start, so end points are exactly what was asked for.
// 2. state(t) low-passes _raw with a short symmetric kernel (the "handover", default ±0.5 s) that is
//    integrated piecewise between segment boundaries. Wherever one move hands over to the next with a
//    different speed (linear drift → glide, a hold → an outCubic push…) the speed changes over ~1 s
//    instead of in one frame. Constant-speed motion passes through unchanged; cuts (dur ≈ 0) stay cuts.
// 3. Additive layers (breathe, shake) are added on top, after the smoothing, so a shake is never filtered.
//
// A cut (camera.cut) is a complete new shot: every key not given keeps its value at the cut (roll resets to
// 0), and every move that started before it stops counting — the fold restarts at the last cut before t.
// roll and fov are view keys like bearing and pitch (0 and MapLibre's 36.87° by default, so a scene that
// never sets them computes exactly what it did before they existed).
import { ease as getEase, prog, lerp, clamp, check } from './ease.js';
import { mercX, mercY, unmercX, unmercY, bbox as bboxOf } from './geo.js';

const VIEW = ['center', 'zoom', 'bearing', 'pitch', 'roll', 'fov', 'fit', 'padding', 'maxZoom', 'zoomOffset', 'offset'];
const KEYS = ['zoom', 'bearing', 'pitch', 'roll', 'fov'];
/** MapLibre's default vertical field of view (degrees): 2·atan(0.75). */
export const FOV0 = (0.6435011087932844 / Math.PI) * 180;
const ROLL_MAX = 14; // banking never rolls further than this (degrees)
const BANK_RATE = 20; // heading rate (°/s) at which bank 1 reaches tanh(1) ≈ 76 % of ROLL_MAX
const rel = (v, from) => (typeof v === 'string' ? from + parseFloat(v) : v);
const minJerk = (p) => p * p * p * (10 + p * (6 * p - 15)); // C2 S-curve: no kick at either end
const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const EARTH = 40075016.686; // m
const TAB = 60; // samples per second of precomputed follow/track tables
const GL = [[-Math.sqrt(0.6), 5 / 9], [0, 8 / 9], [Math.sqrt(0.6), 5 / 9]]; // 3-point Gauss–Legendre
const kern = (u) => (Math.abs(u) >= 1 ? 0 : (15 / 16) * (1 - u * u) ** 2); // biweight, ∫ = 1

export class Camera {
  constructor(scene) {
    this.scene = scene;
    this.base = { center: [0, 20], zoom: 1.6, bearing: 0, pitch: 0, roll: 0, fov: FOV0, offset: [0, 0] };
    this.baseView = null;
    this.segs = [];
    this.handover = 0.5;
  }
  /** Starting view. view = { center, zoom, bearing, pitch, roll, fov, offset } or { fit: geometry|[w,s,e,n], padding } */
  set(view) { check(view, VIEW, 'camera.set()', false); this.baseView = view; this._dirty(); return this; }
  /**
   * Move to a view. Numbers are absolute; strings like '+40' / '-0.5' are relative to wherever the camera is.
   * o = { at, dur, ease, curve, dip } — when both position and zoom change it flies (zooms out, then in); curve≈1.42.
   * dip (0..1, default 1): while a fly is zoomed out, pitch eases toward top-down (no horizon mid-flight).
   */
  to(view, o = {}, label = 'to', win = null) {
    check(view, VIEW, 'camera.to() view', false);
    check(o, ['at', 'dur', 'ease', 'curve', 'dip'], `camera.${label === 'to' ? 'to() options' : label + '()'}`, false);
    const dur = o.dur ?? 3;
    if (typeof dur !== 'number' || !(dur >= 0)) throw new Error(`camera.${label}(): dur must be a number of seconds ≥ 0`);
    this._push({ type: 'to', label, view, at: o.at ?? this.scene.t, dur, ease: getEase(o.ease || 'glide'), curve: o.curve ?? 1.42, dip: o.dip ?? 1, win });
    return this;
  }
  /**
   * Hard cut to a new shot at `at`. Keys not given keep their value at the cut, roll goes back to 0; every move
   * that started before the cut ends there. Start the next move at the cut (drift, orbit, follow…) so the new
   * shot is already moving: a held frame right after a cut reads as a freeze.
   */
  cut(view, o = {}) {
    check(view, VIEW, 'camera.cut() view', false);
    check(o, ['at'], 'camera.cut()', false);
    if (!view || !Object.keys(view).length) throw new Error('camera.cut(view, { at }): pass the view to cut to ({ center, zoom, bearing, pitch } or { fit })');
    this._push({ type: 'to', label: 'cut', cut: true, view, at: o.at ?? this.scene.t, dur: 0, ease: getEase('linear'), curve: 1.42, dip: 0 });
    return this;
  }
  /**
   * Dolly zoom ("vertigo"): the field of view changes while the subject at the centre keeps its size, so the
   * background rushes in (narrower fov) or falls away (wider). Needs pitch to show (≥ 40° reads well).
   * o = { fov: 20 (degrees, 5–100; MapLibre's default is 36.87), at, dur: 3, ease: 'inOutSine' }.
   * Same as camera.to({ fov }); end with { fov: FOV0 }/another dolly if the rest of the film should look normal.
   */
  dolly(o = {}) {
    check(o, ['at', 'dur', 'ease', 'fov'], 'camera.dolly()', false);
    this.to({ fov: o.fov ?? 20 }, { at: o.at, dur: o.dur ?? 3, ease: o.ease ?? 'inOutSine' }, 'dolly');
    return this;
  }
  /**
   * An impact: a few fast, quickly decaying swings of the frame (position, a touch of roll) — an earthquake,
   * an explosion, a landing. Added after smoothing, ends exactly at rest. Use it once in a film.
   * o = { at, dur: 0.9, strength: 1 (≈ 14 px and 0.3° at the first swing), freq: 5 (Hz; ≤ 7 reads at 30 fps),
   *       seed: 1 (direction of the hit), decay: 2.5 (how fast it dies; 0 = only the end taper) }
   */
  shake(o = {}) {
    check(o, ['at', 'dur', 'strength', 'freq', 'seed', 'decay'], 'camera.shake()', false);
    const num = (k, v, lo, hi) => { if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw new Error(`camera.shake(): ${k} must be a number between ${lo} and ${hi}`); return v; };
    const fps = this.scene.fps || 30;
    const freq = num('freq', o.freq ?? 5, 0.5, 30);
    if (freq > fps / 3) this.scene.warn?.(`camera.shake(): freq ${freq} Hz is above ${(fps / 3).toFixed(0)} Hz, which ${fps} fps cannot show as a swing (it reads as jitter); 4–6 Hz reads as a hit`);
    this._push({ type: 'shake', label: 'shake', at: o.at ?? this.scene.t, dur: num('dur', o.dur ?? 0.9, 0.1, 20), strength: num('strength', o.strength ?? 1, 0, 10), freq, seed: o.seed ?? 1, decay: num('decay', o.decay ?? 2.5, 0, 20) });
    return this;
  }
  /** Rotate around the current centre: o = { at, dur, by: degrees, ease }. */
  orbit(o = {}) { check(o, ['at', 'dur', 'by', 'ease'], 'camera.orbit()', false); return this.to({ bearing: (o.by ?? 360) >= 0 ? '+' + (o.by ?? 360) : String(o.by) }, { ease: o.ease ?? 'inOutSine', at: o.at, dur: o.dur }, 'orbit'); }
  /** Slow push/drift so a held shot never feels frozen: o = { at, dur, zoom: '+0.3', bearing: '+6' }. */
  drift(o = {}) { check(o, ['at', 'dur', 'ease', 'zoom', 'bearing', 'pitch'], 'camera.drift()', false); return this.to({ zoom: o.zoom ?? '+0.25', bearing: o.bearing ?? '+0', pitch: o.pitch ?? '+0' }, { ease: o.ease ?? 'linear', at: o.at, dur: o.dur }, 'drift'); }
  /**
   * Crane down: descend from a high, flat view and tilt up into 2.5D while swinging round the subject.
   * Zoom and position land first (at 80 % of dur), the tilt comes late (from 30 %), the swing runs throughout.
   * view defaults: { zoom: '+1.6', pitch: 60, bearing: '+35' } (+ center/fit to land somewhere else).
   */
  crane(view = {}, o = {}) {
    check(view, VIEW, 'camera.crane() view', false);
    const v = { zoom: '+1.6', pitch: 60, bearing: '+35', ...view };
    if (view.fit && view.zoom === undefined) delete v.zoom;
    return this.to(v, { ...o, dur: o.dur ?? 5 }, 'crane', { center: [0, 0.8], zoom: [0, 0.8], bearing: [0, 1], pitch: [0.3, 1] });
  }
  /**
   * Keep the camera on the head of a line while it draws.
   * o = { at, dur, zoom, pitch, bearing: number|'auto', settle: seconds to reach zoom/pitch, blend: seconds to catch the head,
   *       ahead: lead room (fraction of frame height, toward the direction of travel), window, bearingOffset,
   *       lag: seconds of smoothing of the camera path and heading (default 0.45), pullBack: zoom levels to pull back when fast,
   *       bank: 0..1 (true = 0.5) — roll into turns in proportion to how fast the heading turns (≤ 14°), off by default }
   */
  follow(line, o = {}) {
    check(o, ['at', 'dur', 'ease', 'zoom', 'pitch', 'bearing', 'settle', 'blend', 'window', 'bearingOffset', 'ahead', 'lag', 'pullBack', 'bank'], 'camera.follow()', false);
    if (!line || !line.metric) throw new Error('camera.follow(line, options): first argument must be a line created with s.line()');
    bankOf(o.bank, 'camera.follow()');
    if (o.bearing !== undefined && o.bearing !== 'auto' && typeof o.bearing !== 'number' && typeof o.bearing !== 'string') throw new Error(`camera.follow(): bearing must be a number, a '+n' string or 'auto'`);
    const d = line.drawSpan?.();
    this._push({ type: 'follow', line, at: o.at ?? d?.at ?? this.scene.t, dur: o.dur ?? d?.dur ?? 5, o });
    return this;
  }
  /**
   * One continuous move through several views, without stopping at the intermediate ones.
   * keys = [view, view, …] (same keys as camera.to; relative values chain from the previous key).
   * o = { at, dur, ease: 'glide', curve: 1.42, smooth: 0.5, linger: 0.5 } — time is shared by how far each leg looks
   * on screen; smooth = how much the corners at the intermediate keys are rounded (0 = sharp, 1 = very round);
   * linger = how much it slows (never stops) while passing an intermediate key (0 = constant speed, max 0.85).
   * bank = 0..1 (true = 0.5): roll into the path's turns of bearing, as a drone yawing through them would (off by default).
   */
  path(keys, o = {}) {
    check(o, ['at', 'dur', 'ease', 'curve', 'smooth', 'linger', 'dip', 'bank'], 'camera.path()', false);
    if (!Array.isArray(keys) || !keys.length) throw new Error('camera.path(keys, options): keys must be a non-empty array of views ({ center, zoom, bearing, pitch } or { fit })');
    keys.forEach((k, i) => check(k, VIEW, `camera.path() key ${i}`, false));
    this._push({ type: 'path', label: 'path', keys, at: o.at ?? this.scene.t, dur: o.dur ?? 4 * keys.length, ease: getEase(o.ease || 'glide'), curve: o.curve ?? 1.42, smooth: o.smooth ?? 0.35, linger: clamp(o.linger ?? 0.5, 0, 0.85), dip: o.dip ?? 1, bank: bankOf(o.bank, 'camera.path()') });
    return this;
  }
  /**
   * Keep growing lines framed: the camera pulls back as their drawn part grows (instead of riding the head).
   * target = line | [lines]. o = { at, dur, padding: 160, maxZoom: 15, zoomOffset, pitch, bearing, blend, lead: 0.5, lag: 0.5 }
   */
  track(target, o = {}) {
    check(o, ['at', 'dur', 'padding', 'maxZoom', 'zoomOffset', 'pitch', 'bearing', 'blend', 'settle', 'lead', 'lag'], 'camera.track()', false);
    const lines = [].concat(target);
    if (!lines.length || lines.some((l) => !l || !l.metric)) throw new Error('camera.track(lines, options): pass a line created with s.line() or an array of them');
    if (o.bearing !== undefined && typeof o.bearing !== 'number' && typeof o.bearing !== 'string') throw new Error(`camera.track(): bearing must be a number or a '+n' string`);
    if (o.bearing === 'auto') throw new Error(`camera.track(): bearing 'auto' is for camera.follow; pass a number or a '+n' string`);
    const spans = lines.map((l) => l.drawSpan?.()).filter(Boolean);
    const a = spans.length ? Math.min(...spans.map((d) => d.at)) : this.scene.t, b = spans.length ? Math.max(...spans.map((d) => d.at + d.dur)) : a + 5;
    this._push({ type: 'track', label: 'track', lines, at: o.at ?? a, dur: o.dur ?? b - a, o });
    return this;
  }
  /**
   * Hand-held life: a tiny, smooth, seeded wander (position, roll of bearing, zoom, tilt) so held shots breathe.
   * o = { at: 0, dur: until the end, amount: 1, seed: 1 }. Deterministic; amount 1 ≈ ±7 px, ±0.25°, ±0.01 zoom.
   */
  breathe(o = {}) {
    check(o, ['at', 'dur', 'amount', 'seed'], 'camera.breathe()', false);
    const at = o.at ?? 0;
    this._push({ type: 'breathe', label: 'breathe', at, dur: o.dur ?? Math.max(0, (this.scene.duration ?? 20) - at), amount: o.amount ?? 1, seed: o.seed ?? 1 });
    return this;
  }
  /** Seconds over which a change of speed between consecutive moves is spread (half-width, default 0.5; 0 = off). */
  smooth(seconds = 0.5) {
    if (typeof seconds !== 'number' || seconds < 0) throw new Error('camera.smooth(seconds): pass a number ≥ 0 (default 0.5)');
    this.handover = seconds; this._dirty(); return this;
  }

  _push(seg) { this.segs.push(seg); this._sort(); }
  _sort() { this.segs.forEach((s, i) => (s._i ??= i)); this.segs.sort((a, b) => a.at - b.at || a._i - b._i); this._dirty(); }
  _dirty() { this._bps = null; for (const s of this.segs) for (const k of Object.keys(s)) if (k[0] === '_' && k !== '_i') delete s[k]; }

  _resolveView(view, from) {
    const map = this.scene.map;
    const out = {};
    if (view.fit) {
      const b = Array.isArray(view.fit) && typeof view.fit[0] === 'number' && view.fit.length === 4 ? view.fit : bboxOf(view.fit);
      const pad = view.padding ?? 140;
      const padding = typeof pad === 'number' ? { top: pad, bottom: pad, left: pad, right: pad } : { top: 0, bottom: 0, left: 0, right: 0, ...pad };
      const bearing = rel(view.bearing ?? from.bearing, from.bearing);
      // absolutePadding: the fit must not depend on the padding left on the map by the last frame drawn (our
      // `offset`), or the same move would resolve differently in different render workers. The offset puts the
      // centre where a plain padded fit puts it.
      const br = (bearing * Math.PI) / 180, px = (padding.left - padding.right) / 2, py = (padding.top - padding.bottom) / 2;
      // the globe's fit reads the live transform's field of view: fit at the default one, whatever the last frame drawn
      // used, so a fit resolves the same in every render worker (on a flat map a fit does not depend on the fov)
      const tr = map.transform, fov = tr?.fov;
      if (fov !== undefined && Math.abs(fov - FOV0) > 1e-9) tr.setFov(FOV0);
      let cam;
      try { cam = map.cameraForBounds([[b[0], b[1]], [b[2], b[3]]], { padding, bearing, maxZoom: view.maxZoom ?? 17, absolutePadding: true, offset: [Math.cos(br) * px - Math.sin(br) * py, Math.sin(br) * px + Math.cos(br) * py] }); }
      finally { if (fov !== undefined && tr.fov !== fov) tr.setFov(fov); }
      if (!cam) throw new Error('camera: cannot fit bounds ' + JSON.stringify(b));
      out.center = [cam.center.lng, cam.center.lat];
      let z = cam.zoom;
      for (let i = 0; i < 4; i++) z = cam.zoom - this.scene.globeZoomFix(out.center[1], z); // actual → globe-normalised zoom
      out.zoom = z + (view.zoomOffset ?? 0);
    }
    if (view.center) out.center = [view.center[0], view.center[1]];
    for (const k of KEYS) if (view[k] !== undefined) out[k] = rel(view[k], from[k]);
    if (out.center) {
      // shortest way around the world
      let lng = out.center[0];
      while (lng - from.center[0] > 180) lng -= 360;
      while (lng - from.center[0] < -180) lng += 360;
      out.center = [lng, out.center[1]];
    }
    if (out.bearing !== undefined && typeof view.bearing !== 'string') out.bearing = from.bearing + wrap180(out.bearing - from.bearing);
    if (view.offset !== undefined) {
      const f = view.offset;
      if (!Array.isArray(f) || f.length !== 2 || f.some((x) => typeof x !== 'number' || Math.abs(x) > 0.5)) throw new Error('camera: offset must be [x, y] in fractions of the frame, each between -0.5 and 0.5 (e.g. [-0.17, 0] puts the subject on the left third)');
      out.offset = [f[0] * this.scene.width, f[1] * this.scene.height];
    }
    if (out.fov !== undefined && !(out.fov >= 5 && out.fov <= 100)) throw new Error(`camera: fov must end up between 5 and 100 degrees (got ${out.fov}); MapLibre's default is ${FOV0.toFixed(2)}`);
    if (out.roll !== undefined && !(Math.abs(out.roll) <= 60)) throw new Error(`camera: roll must end up between -60 and 60 degrees (got ${out.roll})`);
    return out;
  }

  /** Target of a cut: the whole shot (keys not given hold their value at the cut; roll resets to 0). */
  _cutView(seg, from) {
    const r = this._resolveView(seg.view, from);
    return {
      center: r.center ?? [...from.center], zoom: r.zoom ?? from.zoom, bearing: r.bearing ?? from.bearing, pitch: r.pitch ?? from.pitch,
      roll: r.roll ?? 0, fov: r.fov ?? from.fov, offset: r.offset ?? (r.center ? [0, 0] : [...from.offset]),
    };
  }

  resolve() {
    const zero = { center: [0, 20], zoom: 1.6, bearing: 0, pitch: 0, roll: 0, fov: FOV0, offset: [0, 0] };
    this.base = { ...zero, ...(this.baseView ? this._resolveView(this.baseView, zero) : {}) };
    this._dirty();
    for (const s of this.segs) {
      if (s.label !== 'dolly') continue;
      const p = Math.min(this._raw(s.at).pitch, this._raw(s.at + s.dur).pitch);
      if (p < 35) this.scene.warn?.(`camera.dolly() at ${s.at.toFixed(1)}s: pitch is ${p.toFixed(0)}° — a change of field of view barely shows on a flat view; tilt to 45–65° first`);
    }
  }

  // ---- one segment applied on top of the live state `st` (from = raw state at the segment's start) ----
  _apply(seg, from, st, t) {
    const out = { ...st };
    if (seg.cut) {
      const c = (seg._target ??= this._cutView(seg, from));
      return { ...c, center: [...c.center], offset: [...c.offset] };
    }
    if (seg.type === 'to') {
      const tg = (seg._target ??= this._resolveView(seg.view, from));
      const u = prog(t, seg.at, seg.dur), win = seg.win || seg._autoWin || {};
      const pc = (k) => seg.ease(win[k] ? prog(u, win[k][0], win[k][1] - win[k][0]) : u);
      // absolute values: take over from the live state. Relative values ('+6', orbit, drift) ADD on top of it, so
      // an orbit started while another move is still turning composes with it instead of undoing it.
      const mv = (k) => (typeof seg.view[k] === 'string' ? st[k] + (tg[k] - from[k]) * pc(k) : lerp(st[k], tg[k], pc(k)));
      let hop = 0;
      if (tg.center) {
        const fly = (seg._fly ??= flyPath(from.center, from.zoom, tg.center, tg.zoom ?? from.zoom, seg.curve, this.scene.width, this.scene.height));
        if (!seg.win && !seg._autoWin && tg.pitch !== undefined && Math.abs((tg.zoom ?? from.zoom) - from.zoom) > 4) {
          // a long zoom-in tilts up once it is near the ground; a long zoom-out levels off early
          seg._autoWin = (tg.zoom ?? from.zoom) > from.zoom ? { pitch: [0.35, 1] } : { pitch: [0, 0.65] };
          return this._apply(seg, from, st, t);
        }
        const p = pc('center'), r = fly.at(p), k = 1 - p;
        out.center = [unmercX(r[0] + (mercX(st.center[0]) - mercX(from.center[0])) * k), unmercY(clamp(r[1] + (mercY(st.center[1]) - mercY(from.center[1])) * k, 0.0001, 0.9999))];
        out.zoom = r[2] + (st.zoom - from.zoom) * k;
        hop = Math.max(0, lerp(from.zoom, tg.zoom ?? from.zoom, p) - r[2]);
      } else if (tg.zoom !== undefined) out.zoom = mv('zoom');
      if (tg.offset) out.offset = lerpV(st.offset, tg.offset, pc('center'));
      else if (tg.center) out.offset = lerpV(st.offset, [0, 0], pc('center')); // re-framing recentres
      if (tg.bearing !== undefined) out.bearing = mv('bearing');
      if (tg.pitch !== undefined) out.pitch = mv('pitch');
      if (tg.roll !== undefined) out.roll = mv('roll');
      if (tg.fov !== undefined) out.fov = mv('fov');
      if (hop > 0 && seg.dip) out.pitch *= 1 - dipOf(hop, seg.dip);
    } else if (seg.type === 'follow' || seg.type === 'track') {
      const o = seg.o;
      const tab = (seg._tab ??= seg.type === 'follow' ? this._followTab(seg, from) : this._trackTab(seg, from));
      const r = tab.at(t);
      const blend = minJerk(prog(t, seg.at, o.blend ?? Math.min(1.5, seg.dur / 3)));
      const s = minJerk(prog(t, seg.at, o.settle ?? Math.min(2.5, seg.dur / 2)));
      out.center = [unmercX(lerp(mercX(st.center[0]), r.x, blend)), unmercY(lerp(mercY(st.center[1]), r.y, blend))];
      if (seg.type === 'track') out.zoom = lerp(st.zoom, r.z, blend);
      else if (o.zoom !== undefined || o.pullBack) out.zoom = lerp(st.zoom, rel(o.zoom ?? from.zoom, from.zoom) - (r.pull || 0), s);
      if (o.pitch !== undefined) out.pitch = lerp(st.pitch, rel(o.pitch, from.pitch), s);
      if (o.bearing === 'auto') out.bearing = lerp(st.bearing, r.h + (o.bearingOffset ?? 0), s);
      else if (o.bearing !== undefined) out.bearing = lerp(st.bearing, tab.bearing, s);
      if (r.roll !== undefined) out.roll = lerp(st.roll, r.roll, s);
      if (seg.type === 'follow') {
        // lead room: the head sits back from the centre, away from where it is going (below centre when the map turns with it)
        const ahead = o.ahead ?? (o.bearing === 'auto' ? 0.13 : 0);
        const th = ((r.h - out.bearing) * Math.PI) / 180, A = ahead * this.scene.height;
        out.offset = lerpV(st.offset, [-Math.sin(th) * A, Math.cos(th) * A], s);
      } else out.offset = lerpV(st.offset, [0, 0], blend);
    } else if (seg.type === 'path') {
      const P = (seg._path ??= this._pathOf(seg, from));
      const e = seg.ease(prog(t, seg.at, seg.dur)), k = 1 - e, r = P.at(e);
      out.center = [unmercX(r.x + (mercX(st.center[0]) - mercX(from.center[0])) * k), unmercY(clamp(r.y + (mercY(st.center[1]) - mercY(from.center[1])) * k, 0.0001, 0.9999))];
      out.zoom = r.z + (st.zoom - from.zoom) * k;
      out.bearing = r.b + (st.bearing - from.bearing) * k;
      out.pitch = r.p + (st.pitch - from.pitch) * k;
      out.offset = [r.ox + (st.offset[0] - from.offset[0]) * k, r.oy + (st.offset[1] - from.offset[1]) * k];
      out.roll = r.r + (st.roll - from.roll) * k;
      out.fov = FOV0 + r.f + (st.fov - from.fov) * k; // (path tables keep fov as an offset from the default)
      if (seg.bank) {
        // bank into the bearing's turns: rate of bearing change (°/s) over a short centred window, which also
        // makes the roll lead the turn a little
        const h = 0.12, bAt = (tau) => P.at(seg.ease(prog(tau, seg.at, seg.dur))).b;
        out.roll += bankRoll(seg.bank, (bAt(t + h) - bAt(t - h)) / (2 * h));
      }
    }
    return out;
  }

  /** Raw (unsmoothed) fold of the first n segments at time t. */
  _raw(t, n = this.segs.length) {
    let st = { ...this.base, center: [...this.base.center], offset: [...(this.base.offset || [0, 0])] };
    let i0 = 0; // a cut replaces the whole state: fold from the last one at or before t
    for (let i = n - 1; i > 0; i--) if (this.segs[i].cut && this.segs[i].at <= t) { i0 = i; break; }
    for (let i = i0; i < n; i++) {
      const seg = this.segs[i];
      if (t < seg.at || seg.type === 'breathe' || seg.type === 'shake') continue;
      const from = (seg._from ??= this._raw(seg.at, i));
      st = this._apply(seg, from, st, t);
    }
    return st;
  }

  /** Times where the raw camera may change speed abruptly (segment boundaries): the smoothing integrates between them. */
  _breaks() {
    if (this._bps) return this._bps;
    const b = new Set(), cuts = [0];
    for (const s of this.segs) {
      if (s.type === 'breathe' || s.type === 'shake') continue;
      if (s.dur < 0.05) { cuts.push(s.at); continue; }
      b.add(s.at); b.add(s.at + s.dur);
      if (s.type === 'follow' || s.type === 'track') {
        const o = s.o; b.add(s.at + (o.blend ?? Math.min(1.5, s.dur / 3))); b.add(s.at + (o.settle ?? Math.min(2.5, s.dur / 2)));
      }
      if (s.win) for (const w of Object.values(s.win)) { b.add(s.at + w[0] * s.dur); b.add(s.at + w[1] * s.dur); }
    }
    return (this._bps = { pts: [...b].sort((x, y) => x - y), cuts: [...new Set(cuts)].sort((x, y) => x - y) });
  }

  /** Camera state at time t: { center, zoom, bearing, pitch, offset }. */
  state(t) {
    let st;
    const h = this.handover;
    if (!h) st = this._raw(t);
    else {
      const { pts, cuts } = this._breaks();
      // the cut nearest below/above t bounds where samples are taken; beyond it the motion is mirrored (odd reflection)
      let lo = -Infinity, hi = Infinity;
      for (const c of cuts) { if (c <= t && c > lo) lo = c; if (c > t && c < hi) hi = c; }
      const sample = (tau) => {
        if (tau < lo) { const a = this._raw(lo), b = this._raw(Math.min(2 * lo - tau, hi - 1e-7)); return mix2(a, b); }
        if (tau >= hi) { const a = this._raw(hi - 1e-7), b = this._raw(Math.max(2 * hi - tau, lo)); return mix2(a, b); }
        return this._raw(tau);
      };
      // four sub-intervals that move with t, plus every boundary inside the window (exact up to tiny quadrature error)
      const edges = [t - h, t - h / 2, t, t + h / 2, t + h, ...pts.filter((p) => p > t - h && p < t + h), ...[lo, hi].filter((p) => p > t - h && p < t + h)].sort((a, b) => a - b);
      const acc = { x: 0, y: 0, z: 0, b: 0, p: 0, r: 0, f: 0, ox: 0, oy: 0 };
      let W = 0;
      for (let i = 0; i < edges.length - 1; i++) {
        const a = edges[i], b = edges[i + 1], half = (b - a) / 2, mid = (a + b) / 2;
        if (half <= 1e-9) continue;
        for (const [x, w] of GL) {
          const tau = mid + x * half, k = kern((tau - t) / h) * w * half;
          if (k <= 0) continue;
          const s = sample(tau);
          acc.x += k * mercX(s.center[0]); acc.y += k * mercY(s.center[1]); acc.z += k * s.zoom; acc.b += k * s.bearing; acc.p += k * s.pitch;
          acc.r += k * s.roll; acc.f += k * (s.fov - FOV0); // fov averaged as an offset from the default: stays exactly FOV0 when never set
          acc.ox += k * s.offset[0]; acc.oy += k * s.offset[1]; W += k;
        }
      }
      st = W > 0 ? { center: [unmercX(acc.x / W), unmercY(clamp(acc.y / W, 0.0001, 0.9999))], zoom: acc.z / W, bearing: acc.b / W, pitch: acc.p / W, roll: acc.r / W, fov: FOV0 + acc.f / W, offset: [acc.ox / W, acc.oy / W] } : this._raw(t);
    }
    for (const seg of this.segs) {
      if (seg.type === 'breathe' && t > seg.at && t < seg.at + seg.dur) breathe(seg, st, t);
      else if (seg.type === 'shake' && t > seg.at && t < seg.at + seg.dur) shake(seg, st, t, Math.min(this.scene.width, this.scene.height) / 1080);
    }
    return st;
  }

  /** Camera cuts (any move shorter than 0.05 s after t = 0), in time order. */
  cuts() { return this.segs.filter((s) => s.type !== 'breathe' && s.type !== 'shake' && s.dur < 0.05 && s.at > 0).map((s) => s.at); }
  /** Time of a camera cut in (t − dt, t] (the first frame of a new shot), or null. */
  cutAt(t, dt = 1 / 30) { return this.cuts().find((c) => c <= t && c > t - dt) ?? null; }
  /** Number of cuts at or before t. */
  cutsBefore(t) { return this.cuts().filter((c) => c <= t).length; }

  // ---- follow: the head's path, low-passed in time (no lag: the camera anticipates turns) ----
  _followTab(seg, from) {
    const { line, o } = seg, m = line.metric, H = this.scene.height;
    const lag = o.lag ?? 0.45;
    const zoomF = rel(o.zoom ?? from.zoom, from.zoom);
    const f0 = (tau) => (line.hasDraw ? line.range(tau)[1] : getEase(o.ease || 'inOutSine')(prog(tau, seg.at, seg.dur)));
    const pad = 3 * Math.max(lag, 0.3) + 0.5;
    const T0 = seg.at - pad, n = Math.ceil((seg.dur + 2 * pad) * TAB) + 1;
    // look-ahead window for the heading: about half the frame height of road (or `window` × line length)
    const lat = m.at(0)[1], mpp = (EARTH * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoomF);
    const L = o.window ?? Math.min(0.5, (0.5 * H * mpp) / Math.max(1, m.km * 1000));
    const shift = Math.round(mercX(from.center[0]) - mercX(m.at(0)[0])); // same world copy as the camera
    const X = new Float64Array(n), Y = new Float64Array(n), Hd = new Float64Array(n), F = new Float64Array(n);
    let prevH = null;
    for (let i = 0; i < n; i++) {
      const f = (F[i] = f0(T0 + i / TAB)), p = m.at(f);
      X[i] = mercX(p[0]) + shift; Y[i] = mercY(p[1]);
      const a = m.at(Math.max(0, f - 0.3 * L)), b = m.at(Math.min(1, f + 0.7 * L));
      const dx = mercX(b[0]) - mercX(a[0]), dy = mercY(b[1]) - mercY(a[1]);
      let hh = Math.hypot(dx, dy) > 1e-12 ? (Math.atan2(dx, -dy) * 180) / Math.PI : prevH ?? 0;
      if (prevH !== null) hh = prevH + wrap180(hh - prevH); // unwrapped: never a 360° flip
      Hd[i] = prevH = hh;
    }
    const sx = gauss(X, lag * TAB), sy = gauss(Y, lag * TAB);
    let sh = gauss(Hd, Math.max(lag * 2.2, 0.4) * TAB); // heading: heavier, a camera turns slower than the road
    // put the heading on the turn nearest to where the camera is pointing when the follow starts
    const i0 = clamp(Math.round((seg.at - T0) * TAB), 0, n - 1);
    const k360 = 360 * Math.round((from.bearing - (sh[i0] + (o.bearingOffset ?? 0))) / 360);
    sh = sh.map((v) => v + k360);
    let pull = null;
    if (o.pullBack) {
      // speed-aware zoom: pull back (up to `pullBack` levels) while the head crosses the screen fast
      const scale = 512 * 2 ** zoomF, vref = 0.3 * H;
      pull = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const j0 = Math.max(0, i - 1), j1 = Math.min(n - 1, i + 1);
        const v = (Math.hypot(sx[j1] - sx[j0], sy[j1] - sy[j0]) * scale * TAB) / Math.max(1, j1 - j0);
        pull[i] = o.pullBack * minJerk(clamp(Math.log2(Math.max(v, 1) / vref) / 1.5));
      }
      pull = gauss(pull, 1.0 * TAB);
    }
    let roll = null, lead = 0;
    const bank = bankOf(o.bank, 'camera.follow()');
    if (bank) {
      // banking: roll ∝ how fast the (smoothed) heading turns, low-passed over the lag window and read a little
      // ahead, so the camera rolls in just before the turn and levels out as it straightens
      roll = new Float64Array(n);
      for (let i = 0; i < n; i++) { const j0 = Math.max(0, i - 1), j1 = Math.min(n - 1, i + 1); roll[i] = j1 > j0 ? ((sh[j1] - sh[j0]) * TAB) / (j1 - j0) : 0; }
      // the table is held at both ends (the heading stops turning there), so the roll must be level there too
      const edge = (i) => minJerk(clamp(Math.min(i, n - 1 - i) / TAB));
      roll = gauss(roll, Math.max(lag, 0.3) * TAB).map((v, i) => bankRoll(bank, v) * edge(i));
      lead = 0.3 * Math.max(lag, 0.3);
    }
    const bearing = o.bearing === undefined || o.bearing === 'auto' ? null : typeof o.bearing === 'string' ? from.bearing + parseFloat(o.bearing) : from.bearing + wrap180(o.bearing - from.bearing);
    return { bearing, at: (t) => { const [i, w] = idx(t, T0, n); const r = { x: lin(sx, i, w), y: lin(sy, i, w), h: lin(sh, i, w), pull: pull ? lin(pull, i, w) : 0 }; if (roll) { const [j, v] = idx(t + lead, T0, n); r.roll = lin(roll, j, v); } return r; } };
  }

  // ---- track: fit to the drawn extent of lines, with look-ahead so the head never touches the edge ----
  _trackTab(seg, from) {
    const { lines, o } = seg;
    const lag = o.lag ?? 0.5, lead = o.lead ?? 0.5;
    const pad = 3 * lag + lead + 0.5;
    const T0 = seg.at - pad, n = Math.ceil((seg.dur + 2 * pad) * 30) + 1, RATE = 30;
    const bearing = o.bearing !== undefined ? rel(o.bearing, from.bearing) : from.bearing;
    const pre = lines.map((l) => prefixBox(l.metric.coords));
    // a fit ignores pitch; tilted ground looks shorter, so come in a little (0.25 levels at 45°)
    const pitch = clamp(o.pitch !== undefined ? rel(o.pitch, from.pitch) : from.pitch, 0, 80);
    const zoomOffset = o.zoomOffset ?? 0.5 * Math.log2(1 / Math.cos((pitch * Math.PI) / 180));
    const X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n);
    let zMin = Infinity;
    for (let i = 0; i < n; i++) {
      const tau = Math.min(T0 + i / RATE + lead, seg.at + seg.dur);
      let w = Infinity, s = Infinity, e = -Infinity, nn = -Infinity;
      lines.forEach((l, j) => {
        const f = l.hasDraw ? l.range(tau)[1] : 1;
        const bx = pre[j](l.metric, f);
        w = Math.min(w, bx[0]); s = Math.min(s, bx[1]); e = Math.max(e, bx[2]); nn = Math.max(nn, bx[3]);
      });
      const eps = 1e-5;
      const v = this._resolveView({ fit: [w - eps, s - eps, e + eps, nn + eps], padding: o.padding ?? 160, maxZoom: o.maxZoom ?? 15, zoomOffset, bearing }, from);
      zMin = Math.min(zMin, v.zoom); // drawn extent only grows: never zoom back in
      X[i] = mercX(v.center[0]); Y[i] = mercY(v.center[1]); Z[i] = zMin;
    }
    const sx = gauss(X, lag * RATE), sy = gauss(Y, lag * RATE), sz = gauss(Z, lag * RATE);
    return { bearing, at: (t) => { const [i, w] = idx(t, T0, n, RATE); return { x: lin(sx, i, w), y: lin(sy, i, w), z: lin(sz, i, w), h: bearing }; } };
  }

  // ---- path: van Wijk legs between the keys, sampled by on-screen distance, corners rounded ----
  _pathOf(seg, from) {
    const W = this.scene.width, H = this.scene.height;
    const keys = [{ ...from, offset: [...from.offset] }];
    for (const kv of seg.keys) {
      const prev = keys[keys.length - 1], r = this._resolveView(kv, prev);
      keys.push({ center: r.center ?? prev.center, zoom: r.zoom ?? prev.zoom, bearing: r.bearing ?? prev.bearing, pitch: r.pitch ?? prev.pitch, roll: r.roll ?? prev.roll, fov: r.fov ?? prev.fov, offset: r.offset ?? (r.center ? [0, 0] : prev.offset) });
    }
    const legs = [];
    let S = 0;
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      const fly = flyPath(a.center, a.zoom, b.center, b.zoom, seg.curve, W, H);
      const len = fly.S + Math.abs(b.bearing - a.bearing) / 90 + Math.abs(b.pitch - a.pitch) / 60 + Math.hypot(b.offset[0] - a.offset[0], b.offset[1] - a.offset[1]) / W + Math.abs(b.roll - a.roll) / 60 + Math.abs(b.fov - a.fov) / 40;
      legs.push({ a, b, fly, s0: S, len: Math.max(len, 1e-6) });
      S += Math.max(len, 1e-6);
    }
    const raw = (s) => {
      s = clamp(s, 0, S);
      let L = legs[legs.length - 1];
      for (const g of legs) if (s <= g.s0 + g.len) { L = g; break; }
      const k = clamp((s - L.s0) / L.len), r = L.fly.at(k);
      const hop = Math.max(0, lerp(L.a.zoom, L.b.zoom, k) - r[2]);
      return { x: r[0], y: r[1], z: r[2], b: lerp(L.a.bearing, L.b.bearing, k), p: lerp(L.a.pitch, L.b.pitch, k) * (1 - dipOf(hop, seg.dip)), ox: lerp(L.a.offset[0], L.b.offset[0], k), oy: lerp(L.a.offset[1], L.b.offset[1], k), r: lerp(L.a.roll, L.b.roll, k), f: lerp(L.a.fov, L.b.fov, k) - FOV0 };
    };
    // round the corners: biweight average over ±hs of on-screen distance, mirrored at both ends so they stay put
    const hs = legs.length > 1 ? seg.smooth * Math.min(...legs.map((g) => g.len)) : 0;
    const bps = legs.map((g) => g.s0).concat(S);
    const at = (s) => {
      if (hs <= 1e-9) return raw(s);
      const ref = (u) => (u < 0 ? mixR(raw(0), raw(-u)) : u > S ? mixR(raw(S), raw(2 * S - u)) : raw(u));
      const edges = [s - hs, ...bps.filter((p) => p > s - hs && p < s + hs), s + hs].sort((a, b) => a - b);
      const acc = { x: 0, y: 0, z: 0, b: 0, p: 0, ox: 0, oy: 0, r: 0, f: 0 };
      let Wt = 0;
      for (let i = 0; i < edges.length - 1; i++) {
        const a = edges[i], b = edges[i + 1], half = (b - a) / 2, mid = (a + b) / 2;
        for (const [x, w] of GL) { const u = mid + x * half, k = kern((u - s) / hs) * w * half, r = ref(u); for (const c in acc) acc[c] += k * r[c]; Wt += k; }
      }
      for (const c in acc) acc[c] /= Wt;
      return acc;
    };
    // linger: slow down (never stop) while passing each intermediate key. Time ∝ ∫ dσ / speed(σ).
    const N = 600, Tc = new Float64Array(N + 1), speed = (s) => {
      let v = 1;
      for (let i = 1; i < legs.length; i++) { const w = 0.5 * Math.min(legs[i - 1].len, legs[i].len), x = (s - legs[i].s0) / w; if (Math.abs(x) < 1) v -= seg.linger * 0.5 * (1 + Math.cos(Math.PI * x)); }
      return Math.max(0.15, v);
    };
    for (let i = 1; i <= N; i++) Tc[i] = Tc[i - 1] + (0.5 / speed(((i - 1) / N) * S) + 0.5 / speed((i / N) * S)) / N;
    const warp = (e) => {
      const target = e * Tc[N];
      let lo = 0, hi = N;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (Tc[m] <= target) lo = m; else hi = m; }
      return ((lo + (Tc[hi] > Tc[lo] ? (target - Tc[lo]) / (Tc[hi] - Tc[lo]) : 0)) / N) * S;
    };
    return { S, at: (e) => at(warp(clamp(e))) };
  }
}

const lerpV = (a, b, p) => [lerp(a[0], b[0], p), lerp(a[1], b[1], p)];
/** Fraction of the pitch given up while a fly is `hop` zoom levels above its straight zoom line (≤ 70 % at 3+ levels). */
const dipOf = (hop, dip) => dip * 0.7 * minJerk(clamp(hop / 3));
/** 2a − b on a camera state (odd reflection used at cuts and at t = 0). */
function mix2(a, b) {
  return {
    center: [unmercX(2 * mercX(a.center[0]) - mercX(b.center[0])), unmercY(clamp(2 * mercY(a.center[1]) - mercY(b.center[1]), 0.0001, 0.9999))],
    zoom: 2 * a.zoom - b.zoom, bearing: 2 * a.bearing - b.bearing, pitch: 2 * a.pitch - b.pitch,
    roll: 2 * a.roll - b.roll, fov: 2 * a.fov - b.fov,
    offset: [2 * a.offset[0] - b.offset[0], 2 * a.offset[1] - b.offset[1]],
  };
}
/** Validate a `bank` option: false/undefined → 0, true → 0.5, else a number 0..1. */
function bankOf(v, what) {
  if (v === undefined || v === false || v === 0) return 0;
  if (v === true) return 0.5;
  if (typeof v !== 'number' || !(v > 0 && v <= 1)) throw new Error(`${what}: bank must be true or a number between 0 and 1 (0.5 is a gentle bank, 1 a steep one)`);
  return v;
}
/**
 * Roll (degrees) for a heading turning at `rate` °/s. Positive rate = turning clockwise on the map (to the right);
 * the camera rolls into the turn, like an aircraft (MapLibre's roll > 0 turns the image counter-clockwise: the
 * horizon rises on the right, which is what a right bank looks like from inside).
 */
const bankRoll = (bank, rate) => ROLL_MAX * Math.tanh((bank * rate) / BANK_RATE);
function mixR(a, b) { const o = {}; for (const k in a) o[k] = 2 * a[k] - b[k]; return o; }
function idx(t, T0, n, rate = TAB) { const x = clamp((t - T0) * rate, 0, n - 1), i = Math.min(n - 2, Math.floor(x)); return [Math.max(0, i), x - Math.max(0, i)]; }
/** Catmull-Rom read of a sampled table (C1, so derivatives of the camera stay continuous). */
const lin = (a, i, w) => {
  const n = a.length;
  if (n < 2) return a[0];
  const p0 = a[Math.max(0, i - 1)], p1 = a[i], p2 = a[i + 1], p3 = a[Math.min(n - 1, i + 2)];
  return p1 + 0.5 * w * (p2 - p0 + w * (2 * p0 - 5 * p1 + 4 * p2 - p3 + w * (3 * (p1 - p2) + p3 - p0)));
};
/** Gaussian low-pass of a sampled signal (sigma in samples), edges held. */
function gauss(a, sigma) {
  if (sigma < 0.5) return Float64Array.from(a);
  const r = Math.ceil(3 * sigma), w = new Float64Array(2 * r + 1);
  for (let j = -r; j <= r; j++) w[j + r] = Math.exp(-(j * j) / (2 * sigma * sigma));
  const n = a.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, W = 0;
    for (let j = -r; j <= r; j++) { const v = a[Math.min(n - 1, Math.max(0, i + j))]; s += v * w[j + r]; W += w[j + r]; }
    out[i] = s / W;
  }
  return out;
}
/** bbox of a path from its start to fraction f, O(log n): prefix min/max per vertex. */
function prefixBox(coords) {
  const n = coords.length, P = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) {
    const c = coords[i], j = i * 4;
    P[j] = i ? Math.min(P[j - 4], c[0]) : c[0]; P[j + 1] = i ? Math.min(P[j - 3], c[1]) : c[1];
    P[j + 2] = i ? Math.max(P[j - 2], c[0]) : c[0]; P[j + 3] = i ? Math.max(P[j - 1], c[1]) : c[1];
  }
  return (m, f) => {
    const d = clamp(f) * m.km, cum = m.cum;
    let i = 0, hi = cum.length - 1;
    while (hi - i > 1) { const k = (i + hi) >> 1; if (cum[k] <= d) i = k; else hi = k; }
    const j = i * 4, h = m.at(f);
    return [Math.min(P[j], h[0]), Math.min(P[j + 1], h[1]), Math.max(P[j + 2], h[0]), Math.max(P[j + 3], h[1])];
  };
}
/** Seeded, smooth, tiny wander added to a state (sum of slow incommensurate sines, faded in and out). */
function breathe(seg, st, t) {
  const env = minJerk(prog(t, seg.at, Math.min(1.5, seg.dur / 3))) * (1 - minJerk(prog(t, seg.at + seg.dur - Math.min(1.5, seg.dur / 3), Math.min(1.5, seg.dur / 3))));
  let s = (seg.seed * 2654435761) >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let x = s; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const n = () => { let v = 0; for (const f of [0.071, 0.113, 0.181]) v += Math.sin(2 * Math.PI * f * (0.85 + 0.3 * rnd()) * t + 2 * Math.PI * rnd()) / 1.9; return v; };
  const A = seg.amount * env;
  st.offset = [st.offset[0] + 7 * A * n(), st.offset[1] + 5 * A * n()];
  st.bearing += 0.25 * A * n();
  st.zoom += 0.01 * A * n();
  st.pitch += 0.35 * A * n() * clamp(st.pitch / 8);
}
/**
 * Impact: damped swings that all start at zero displacement (so the frame never jumps — it is kicked) and taper to
 * exactly zero at the end. Mostly along one seeded direction (near vertical: a blow from above or below), a smaller
 * perpendicular swing at an incommensurate frequency, and a touch of roll. `u` = px scale (1 at 1080p).
 */
function shake(seg, st, t, u) {
  const tau = t - seg.at, p = tau / seg.dur;
  if (p <= 0 || p >= 1) return;
  const env = (1 - p) ** 2 * Math.exp(-seg.decay * p) * seg.strength;
  let s = (Number(seg.seed) * 2654435761) >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let x = s; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const th = Math.PI / 2 + (rnd() - 0.5) * 1.2, side = rnd() < 0.5 ? -1 : 1, w = 2 * Math.PI * seg.freq * tau;
  const a = 18 * u * env * Math.sin(w), b = 5.5 * u * env * Math.sin(1.37 * w) * side;
  st.offset = [st.offset[0] + a * Math.cos(th) - b * Math.sin(th), st.offset[1] + a * Math.sin(th) + b * Math.cos(th)];
  st.roll = (st.roll || 0) + 0.45 * env * Math.sin(0.83 * w) * side;
}

/** van Wijk & Nuij smooth zoom-and-pan between two views (same maths as MapLibre flyTo). at(k) → [mercX, mercY, zoom]; S = on-screen length. */
function flyPath(c0, z0, c1, z1, rho, width, height) {
  const scale0 = 512 * 2 ** z0;
  const p0 = [mercX(c0[0]) * scale0, mercY(c0[1]) * scale0];
  const p1 = [mercX(c1[0]) * scale0, mercY(c1[1]) * scale0];
  const d = [p1[0] - p0[0], p1[1] - p0[1]];
  const u1 = Math.hypot(d[0], d[1]);
  const w0 = Math.max(width, height);
  const w1 = w0 / 2 ** (z1 - z0);
  const rho2 = rho * rho;
  const r = (i) => { const b = (w1 * w1 - w0 * w0 + (i ? -1 : 1) * rho2 * rho2 * u1 * u1) / (2 * (i ? w1 : w0) * rho2 * u1); return Math.log(Math.sqrt(b * b + 1) - b); };
  let w, u, S;
  const r0 = u1 > 1e-6 ? r(0) : NaN;
  if (u1 < 1e-6 || !isFinite(r0) || !isFinite(r(1))) {
    const k = w1 < w0 ? -1 : 1;
    S = Math.abs(Math.log(w1 / w0)) / rho;
    u = () => (u1 < 1e-6 ? 0 : null);
    w = (s) => Math.exp(k * rho * s);
  } else {
    S = (r(1) - r0) / rho;
    w = (s) => Math.cosh(r0) / Math.cosh(r0 + rho * s);
    u = (s) => (w0 * ((Math.cosh(r0) * Math.tanh(r0 + rho * s) - Math.sinh(r0)) / rho2)) / u1;
  }
  const P0 = [mercX(c0[0]), mercY(c0[1]), z0], P1 = [mercX(c1[0]), mercY(c1[1]), z1];
  return {
    S,
    at(k) {
      if (k >= 1) return P1;
      if (k <= 0) return P0;
      const s = k * S;
      let uu = u(s);
      if (uu === null) uu = k;
      const x = (p0[0] + d[0] * uu) / scale0, y = (p0[1] + d[1] * uu) / scale0;
      const zoom = S === 0 ? lerp(z0, z1, k) : z0 + Math.log2(1 / w(s));
      return [x, y, zoom];
    },
  };
}
