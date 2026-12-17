// Motion and pacing checks: camera speed and jolts, frozen frames, the end hold, reading time, crowding.
//
// Everything here is a pure function of the timeline: the camera is sampled at the frame rate with
// camera.state(t) (no map, no DOM), and elements are judged from their at / dur / end / outDur. Screen
// motion is measured with a flat projection of the camera state (centre, zoom, bearing, offset; pitch
// as a vertical squash): exact enough to tell a whip pan from a glide, and ~1 ms per second of video.
import { mercX, mercY, unmercX, unmercY } from '../geo.js';
import { parse } from '../color.js';

// Thresholds. Speeds are in frame-widths per second (the frame's long side), measured as the average
// on-screen speed of five ground points (centre and four points at ±30 % of the frame).
export const MOTION = {
  still: 0.0008, // below this the camera is not moving (breathe() alone is ~0.002)
  moving: 0.06, // above this the camera is making a move (not a drift)
  fast: 1.5, // a viewer stops following the ground (hint above, warn above fastWarn)
  fastWarn: 2.5,
  fastFor: 0.2, // seconds above `fast` before it counts
  jolt: 3, // frame-widths/s² of acceleration in one frame that stands out from its neighbours…
  joltRatio: 5, // …by this factor
  frozen: 1.5, // seconds of a still camera with nothing animating
  endHold: 1.5, // the last arrival / camera move should land at least this long before the end
  deadAir: 4.5, // seconds with nothing arriving, drawing or moving while more is to come
  readBase: 0.3, readPerChar: 0.05, // seconds to read a text: base + per character
  flash: 0.5, // shorter on screen than this = a flash
  labelFast: 0.6, // a label arriving on a point that moves faster than this cannot be read (warn ×2)
  crowd: 4, crowdWithin: 0.07, // this many DOM elements arriving within this many seconds
  texts: 4, // separate screen texts on at once
  draw: 1.4, // a drawing head faster than this (warn above drawWarn)
  drawWarn: 2.4,
  accents: 3, // distinct saturated hues before it stops reading as one accent
};

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const f1 = (x) => x.toFixed(1);
const kindOf = (el) => el.constructor.name;
const isText = (el) => el.text != null && String(el.text).trim() !== '';
const chars = (el) => String(el.text ?? '').replace(/\s+/g, ' ').trim().length + String(el.o?.sub ?? '').replace(/\s+/g, ' ').trim().length;
const segName = (sg) => `camera.${sg.label === 'to' || !sg.label ? sg.type === 'to' ? 'to' : sg.type : sg.label}() ${f1(sg.at)}–${f1(sg.at + sg.dur)}s`;
/** Merge [a, b] intervals. */
function union(list) {
  const s = list.filter((x) => x && x[1] > x[0]).sort((p, q) => p[0] - q[0]), out = [];
  for (const x of s) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([x[0], x[1]]); }
  return out;
}
const inside = (iv, t) => iv.some(([a, b]) => t >= a && t <= b);
/** Runs of consecutive true samples: [[i0, i1], …] (inclusive). */
function runs(flags) {
  const out = [];
  let s = -1;
  for (let i = 0; i <= flags.length; i++) {
    if (i < flags.length && flags[i]) { if (s < 0) s = i; } else if (s >= 0) { out.push([s, i - 1]); s = -1; }
  }
  return out;
}

export default function motion(ctx) {
  const { scene, note, name, id } = ctx;
  const D = scene.duration, W = scene.width, H = scene.height, fps = scene.fps || 30, dt = 1 / fps;
  const W0 = Math.max(W, H);
  const cam = scene.camera;
  // moves the viewer reads as camera moves: not the additive layers (breathe, shake)
  const segs = cam.segs.filter((s) => s.type !== 'breathe' && s.type !== 'shake');
  // hard cuts: camera.cuts() when the camera exposes it, else any move with dur ≈ 0
  const cutList = typeof cam.cuts === 'function' ? cam.cuts() : null;
  const cuts = (Array.isArray(cutList) ? cutList.map((c) => (typeof c === 'number' ? c : c?.at)) : segs.filter((s) => s.dur < 0.05 || s.label === 'cut').map((s) => s.at)).filter(num);
  const nearCut = (t) => cuts.some((c) => Math.abs(t - c) < 1.5 * dt);
  // windows that are deliberate and must not read as a whip or a jolt: a shake (impact), a dolly (fov change)
  const exempt = cam.segs.filter((s) => s.type === 'shake' || s.label === 'shake' || s.label === 'dolly').map((s) => [s.at - dt, s.at + (s.dur || 0) + 2 * dt]);
  const isExempt = (t) => exempt.some(([a, b]) => t >= a && t <= b);
  const els = [...scene.domEls, ...scene.mapEls];

  // ---- the camera, sampled at the frame rate ----
  const N = Math.max(2, Math.round(D * fps) + 1);
  const T = (i) => Math.min(i * dt, D);
  const S = [];
  const globe = !!scene.cfg.globe, RAD = Math.PI / 180;
  for (let i = 0; i < N; i++) {
    const st = cam.state(T(i));
    const z = st.zoom + scene.globeZoomFix(st.center[1], st.zoom);
    const b = (st.bearing + (st.roll || 0)) * RAD, la = st.center[1] * RAD; // roll turns the image like a bearing change
    S.push({
      lng: st.center[0], cx: mercX(st.center[0]), cy: mercY(st.center[1]), k: 512 * 2 ** z, sl: Math.sin(la), cl: Math.cos(la), R: (512 * 2 ** z) / (2 * Math.PI * Math.cos(la)),
      c: Math.cos(b), s: Math.sin(b), q: Math.cos(Math.min(Math.max(st.pitch, 0), 85) * RAD), ox: st.offset?.[0] || 0, oy: st.offset?.[1] || 0, zoom: z, bearing: st.bearing + (st.roll || 0),
    });
  }
  // Ground → screen with sample i's camera, as [east, south] px from the view centre: mercator on flat maps,
  // orthographic on the globe (a point on the far side → null). Then bearing, a pitch squash and the offset.
  const local = (a, lng, lat) => {
    if (!globe) { let dx = mercX(lng) - a.cx; dx -= Math.round(dx); return [dx * a.k, (mercY(lat) - a.cy) * a.k]; }
    const p = lat * RAD, dl = (lng - a.lng) * RAD, cp = Math.cos(p);
    if (a.sl * Math.sin(p) + a.cl * cp * Math.cos(dl) < 0) return null;
    return [a.R * cp * Math.sin(dl), -a.R * (a.cl * Math.sin(p) - a.sl * cp * Math.cos(dl))];
  };
  const scr = (i, lng, lat) => {
    const a = S[i], l = local(a, lng, lat);
    if (!l) return null;
    const [dx, dy] = l;
    return [W / 2 + a.ox + dx * a.c + dy * a.s, H / 2 + a.oy + (-dx * a.s + dy * a.c) * a.q];
  };
  const ground = (i, px, py) => {
    const a = S[i], sx = px - W / 2 - a.ox, sy = (py - H / 2 - a.oy) / Math.max(a.q, 0.2);
    const dx = sx * a.c - sy * a.s, dy = sx * a.s + sy * a.c;
    if (!globe) return [unmercX(a.cx + dx / a.k), unmercY(a.cy + dy / a.k)];
    const x = dx / a.R, y = -dy / a.R, r = Math.hypot(x, y);
    if (r >= 1) return null;
    if (r < 1e-12) return [a.lng, Math.asin(a.sl) / RAD];
    const c = Math.asin(r), sc = Math.sin(c), cc = Math.cos(c);
    return [a.lng + Math.atan2(x * sc, r * cc * a.cl - y * sc * a.sl) / RAD, Math.asin(cc * a.sl + (y * sc * a.cl) / r) / RAD];
  };
  const PROBES = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]].map(([x, y]) => [x * W, y * H]);
  // per frame i (from i to i+1): probe displacement vectors (px) and the mean speed (frame-widths / s).
  // A probe that misses the ground (space around a globe) counts as still.
  const V = [], speed = new Float64Array(N - 1);
  for (let i = 0; i < N - 1; i++) {
    const v = [];
    let sum = 0, hit = 0;
    for (const [px, py] of PROBES) {
      const g = ground(i, px, py), p = g && scr(i + 1, g[0], g[1]);
      const dx = p ? p[0] - px : NaN, dy = p ? p[1] - py : NaN;
      v.push(dx, dy); if (p) { sum += Math.hypot(dx, dy); hit++; }
    }
    V.push(v);
    speed[i] = nearCut(T(i) + dt / 2) || !hit ? 0 : (sum / hit) * fps / W0;
  }
  const zoomRate = (i) => (S[i + 1].zoom - S[i].zoom) * fps;
  const rotRate = (i) => (S[i + 1].bearing - S[i].bearing) * fps;
  const panRate = (i) => (Number.isFinite(V[i][0]) ? Math.hypot(V[i][0], V[i][1]) * fps / W0 : 0);
  const segsAt = (t) => segs.filter((s) => s.dur >= 0.05 && s.label !== 'cut' && t >= s.at - 0.05 && t <= s.at + s.dur + 0.05);
  const peak = (a, b) => { let m = a; for (let i = a; i <= b; i++) if (speed[i] > speed[m]) m = i; return m; };
  /** What the camera is doing at frame i, in screen terms. */
  const describe = (i) => {
    const z = Math.abs(zoomRate(i)), r = Math.abs(rotRate(i)), p = panRate(i);
    const parts = [];
    if (p > 0.3) parts.push(`pans ${p.toFixed(1)} frame-widths/s`);
    if (z > 0.6) parts.push(`zooms ${z.toFixed(1)} levels/s`);
    if (r > 15) parts.push(`turns ${Math.round(r)}°/s`);
    return parts.length ? parts.join(', ') : `moves the ground ${speed[i].toFixed(1)} frame-widths/s`;
  };

  // ---- camera: too fast to read ----
  const fastRuns = runs(Array.from(speed, (v, i) => v > MOTION.fast && !isExempt(T(i) + dt / 2))).filter(([a, b]) => (b - a + 1) * dt >= MOTION.fastFor);
  for (const [a, b] of fastRuns) {
    const m = peak(a, b), t = T(m), v = speed[m];
    const sg = segsAt(t).sort((x, y) => x.dur - y.dur);
    const own = sg.find((s) => s.type === 'to' || s.type === 'path') || sg[0];
    const lvl = v > MOTION.fastWarn ? 'warn' : 'hint';
    let fix = 'slow it down';
    if (own) {
      const need = Math.ceil(own.dur * (v / (MOTION.fast * 0.9)) * 2) / 2;
      fix = own.type === 'follow' ? `the followed line draws too fast for the shot — give the draw (and the follow) more time, or pullBack` : `give ${segName(own)} dur ≈ ${need}s${own.type === 'to' && own.view?.center && sg.length < 2 ? ', or cut (dur: 0) if the trip itself does not matter' : ''}`;
    }
    const k = `fast:${own ? segs.indexOf(own) : Math.round(t)}`;
    note(k, `camera ${describe(m)} at its peak (${v.toFixed(1)} frame-widths/s for ${((b - a + 1) * dt).toFixed(1)}s) — too fast to follow; ${fix}`, T(a), lvl);
    note(k, '', T(b + 1), lvl);
  }

  // ---- camera: jolts (velocity jumps between consecutive frames that are not cuts) ----
  const acc = new Float64Array(N - 1);
  for (let i = 1; i < N - 1; i++) {
    if (nearCut(T(i)) || nearCut(T(i) - dt) || nearCut(T(i) + dt) || isExempt(T(i))) continue;
    let s2 = 0, n = 0;
    for (let j = 0; j < V[i].length; j += 2) {
      const ax = V[i][j] - V[i - 1][j], ay = V[i][j + 1] - V[i - 1][j + 1];
      if (Number.isFinite(ax) && Number.isFinite(ay)) { s2 += ax * ax + ay * ay; n++; } // only probes on the ground in both frames
    }
    acc[i] = n ? (Math.sqrt(s2 / n) * fps * fps) / W0 : 0; // frame-widths/s²
  }
  const jolts = [];
  for (let i = 1; i < N - 1; i++) {
    if (acc[i] < MOTION.jolt) continue;
    const nb = [];
    for (let j = i - 6; j <= i + 6; j++) if (j > 0 && j < N - 1 && Math.abs(j - i) > 1) nb.push(acc[j]);
    nb.sort((x, y) => x - y);
    const med = nb.length ? nb[nb.length >> 1] : 0;
    if (acc[i] > MOTION.joltRatio * Math.max(med, 0.05) && acc[i] >= acc[i - 1] && acc[i] >= (acc[i + 1] ?? 0)) jolts.push(i);
  }
  for (const i of jolts) {
    const t = T(i), before = speed[i - 1], after = speed[i];
    const near = segs.filter((s) => s.dur >= 0.05 && s.label !== 'cut' && (Math.abs(s.at - t) < 0.2 || Math.abs(s.at + s.dur - t) < 0.2));
    const what = after < before * 0.35 ? 'stops dead' : before < after * 0.35 ? 'kicks off' : 'jerks';
    const who = near.length ? ` at the seam of ${near.map(segName).join(' and ')}` : '';
    const fix = cam.handover === 0 ? 'camera.smooth(0) turned the handover off — remove it' : near.length ? 'start the next move before this one lands, use ease: \'glide\', or raise camera.smooth()' : 'the move\'s ease kicks — use \'glide\' or \'inOutSine\'';
    note(`jolt:${Math.round(t * 4)}`, `camera ${what}${who} (${before.toFixed(2)} → ${after.toFixed(2)} frame-widths/s in one frame) — ${fix}`, t, 'warn');
  }

  // ---- what is animating when ----
  const counters = scene.domEls.filter((e) => typeof e.value === 'function');
  const changing = (el) => {
    const iv = [];
    let prev = null, start = null;
    for (let t = Math.max(0, el.at); t <= D + 1e-6; t += 0.1) {
      let v;
      try { v = el.value(t); } catch { return iv; }
      const moving = prev !== null && v !== prev;
      if (moving && start === null) start = t - 0.1;
      if (!moving && start !== null) { iv.push([start, t]); start = null; }
      prev = v;
    }
    if (start !== null) iv.push([start, D]);
    return iv;
  };
  /** Intervals during which an element visibly changes (enters, leaves, draws, counts, pulses). */
  const live = (el) => {
    const iv = [];
    if (num(el.at)) {
      iv.push([el.at, el.at + (num(el.dur) ? el.dur : 0.5)]);
      if (num(el.end)) iv.push([el.end, el.end + (el.outDur ?? 0.6)]);
    }
    const d = el.drawSpan?.();
    if (d) iv.push([d.at, d.at + d.dur]);
    for (const f of el.flows || []) iv.push([f.at, f.end ?? D]);
    if (el.features) for (const f of el.features) if (num(f._t)) iv.push([f._t, f._t + Math.max(el.dur || 0.5, f._p || 0)]);
    if (kindOf(el) === 'PinEl' && el.o?.kind === 'pulse' && num(el.at)) iv.push([el.at, num(el.end) ? el.end : D]);
    if (kindOf(el) === 'PingEl' && num(el.end)) iv.push([el.at, el.end + el.outDur]);
    if (counters.includes(el)) iv.push(...changing(el));
    return iv;
  };
  const alive = union(els.flatMap(live));
  /** Arrivals: something new comes on screen (entrances, draws, point pops). */
  const arrive = (el) => {
    const iv = [];
    // a ripple / ping / mover keeps going after it has arrived: only its start is an arrival
    if (num(el.at)) iv.push([el.at, el.at + (/Ripple|Ping|Mover|Timebar/.test(kindOf(el)) ? Math.min(1, el.dur || 1) : num(el.dur) ? el.dur : 0.5)]);
    const d = el.drawSpan?.();
    if (d) iv.push([d.at, d.at + d.dur]);
    if (el.features) for (const f of el.features) if (num(f._t)) iv.push([f._t, f._t + (el.dur || 0.5)]);
    return iv;
  };

  // ---- frozen frame: still camera and nothing animating ----
  const still = Array.from(speed, (v, i) => v < MOTION.still && !inside(alive, T(i) + dt / 2));
  for (const [a, b] of runs(still)) {
    const len = (b - a + 1) * dt;
    if (len < MOTION.frozen) continue;
    note(`frozen:${a}`, `the picture is a still for ${len.toFixed(1)}s (camera stopped, nothing entering, drawing or counting) — add camera.breathe() under the hold or a slow camera.drift()`, T(a), 'warn');
    note(`frozen:${a}`, '', T(b + 1), 'warn');
  }

  // ---- the camera never moves ----
  const moved = speed.some((v) => v > MOTION.still);
  if (!moved) note('nomove', 'the camera never moves — a map film needs a camera: at least camera.breathe(), better a slow drift() or a push-in', 0, 'warn');
  else if (!segs.length) note('nomove', 'the camera only breathes — one slow move (drift, crane, push-in) gives the film a direction', 0, 'hint');

  // ---- end hold ----
  const vEnd = speed[N - 2];
  if (vEnd > MOTION.moving * 3 && !isExempt(T(N - 2))) {
    note('endmove', `the video ends mid-move (camera ${describe(N - 2)}) — let the last move land and hold ~2 s: extend duration or shorten the move`, D, 'warn');
  } else {
    let lastMove = -1;
    for (let i = N - 2; i >= 0; i--) if (speed[i] > MOTION.moving) { lastMove = i; break; }
    let lastEl = null, lastT = -1;
    for (const el of els) for (const [a, b] of arrive(el)) if (a < D && b > lastT) { lastT = b; lastEl = el; }
    const tm = lastMove >= 0 ? T(lastMove + 1) : -1;
    const [land, what] = tm > lastT ? [tm, 'the last camera move'] : [lastT, lastEl ? name(lastEl) : 'the last element'];
    const hold = D - land;
    if (land > 0 && hold < MOTION.endHold) {
      note('endhold', `${what} lands at ${f1(Math.min(land, D))}s, ${hold > 0 ? hold.toFixed(1) + 's' : 'not'} before the end — the last thing should settle ~2 s before the end: extend duration to ≈ ${Math.ceil(land + 2)}s or bring it earlier`, Math.min(land, D), hold < 0.6 ? 'warn' : 'hint');
    }
  }
  for (const el of els) if (num(el.at) && el.at >= D - 1 && el.at < D) note('late:' + id(el), `${name(el)} first appears at ${el.at.toFixed(2)}s, in the last second — nobody will see it: bring it earlier or extend duration`, el.at, 'warn');

  // ---- timing slips ----
  for (const el of els) {
    if (num(el.at) && el.at >= D) continue; // never shows, or ends before it starts: reported once, by audit/layout.js
    if (!num(el.at) || !num(el.end) || kindOf(el) === 'PingEl' || kindOf(el) === 'MoverEl') continue;
    if (el.end <= el.at) continue;
    else if (el.end < el.at + el.dur - 0.05) note('slip:' + id(el), `${name(el)} starts leaving at ${f1(el.end)}s, before its entrance finishes (${f1(el.at + el.dur)}s) — move end later or shorten dur`, el.end, 'warn');
    else if (el.end + el.outDur - el.at < MOTION.flash) note('flash:' + id(el), `${name(el)} is on screen for only ${(el.end + el.outDur - el.at).toFixed(2)}s — a flash; keep it at least ~1 s or drop it`, el.at, 'warn');
  }
  for (const el of scene.mapEls) {
    const d = el.drawSpan?.();
    if (!d) continue;
    if (d.at >= D) note('draw:' + id(el), `a line starts drawing at ${f1(d.at)}s, after the video ends — it never shows`, D, 'error');
    else if (d.at + d.dur > D + 0.02) note('draw:' + id(el), `a line is still drawing when the video ends (draw ${f1(d.at)}–${f1(d.at + d.dur)}s, video ${D}s) — shorten the draw or extend duration`, D, 'warn');
  }
  for (const el of counters) {
    let a, b;
    try { a = el.value(D - dt); b = el.value(D - dt - 0.15); } catch { continue; }
    if (typeof a === 'number' && a !== b && !(el.o?.follow && el.o.follow.drawSpan?.() && el.o.follow.drawSpan().at + el.o.follow.drawSpan().dur > D + 0.02)) note('count:' + id(el), `${name(el)} is still counting on the last frame — the final figure is never read: let it land ~2 s before the end`, D, 'warn');
  }
  for (const sg of segs) {
    if (sg.type !== 'follow' && sg.type !== 'track') continue;
    const lines = sg.type === 'follow' ? [sg.line] : sg.lines;
    const spans = lines.map((l) => l.drawSpan?.()).filter(Boolean);
    if (!spans.length) continue;
    const a = Math.min(...spans.map((d) => d.at)), b = Math.max(...spans.map((d) => d.at + d.dur));
    if (sg.at + sg.dur > b + 1 || sg.at < a - 1) note(`followspan:${segs.indexOf(sg)}`, `${segName(sg)} rides a line that draws ${f1(a)}–${f1(b)}s — outside that the camera follows nothing; match its at/dur to the draw (omit them to inherit it)`, sg.at, 'warn');
  }

  // ---- reading time ----
  for (const el of scene.domEls) {
    if (!isText(el) || !num(el.at) || el.at >= D || (num(el.end) && el.end <= el.at)) continue; // never shown: reported by audit/layout.js
    const n = chars(el), need = MOTION.readBase + MOTION.readPerChar * n;
    // readable: from when most of it has been revealed until it is mostly gone
    const inAt = el.at + 0.7 * (num(el.dur) ? el.dur : 0), out = num(el.end) ? el.end + 0.3 * el.outDur : D;
    const full = out - inAt;
    if (full >= 0.85 * need || (num(el.end) && el.end + el.outDur - el.at < MOTION.flash)) continue; // flashes are reported above
    note('read:' + id(el), `${name(el)} is readable for only ${Math.max(0, full).toFixed(1)}s — ${n} characters need ≈ ${need.toFixed(1)}s to read: ${num(el.end) ? 'move end later' : 'bring it in earlier'} or say less`, el.at, full < need * 0.6 ? 'warn' : 'hint');
  }

  // ---- labels arriving on a fast-moving point ----
  const frame = (t) => Math.max(0, Math.min(N - 2, Math.round(t * fps)));
  for (const el of scene.domEls) {
    if (!isText(el) || !el.lnglat || !num(el.at) || el.at >= D) continue;
    let sum = 0, n = 0;
    for (let i = frame(el.at); i <= frame(Math.min(D, el.at + (el.dur || 0.9))); i++) {
      const p = scr(i, el.lnglat[0], el.lnglat[1]), q = scr(i + 1, el.lnglat[0], el.lnglat[1]);
      if (!p || !q || p[0] < -100 || p[1] < -100 || p[0] > W + 100 || p[1] > H + 100) continue;
      sum += (Math.hypot(q[0] - p[0], q[1] - p[1]) * fps) / W0; n++;
    }
    const v = n ? sum / n : 0;
    if (v > MOTION.labelFast) note('lblfast:' + id(el), `${name(el)} arrives while the map under it moves ${v.toFixed(1)} frame-widths/s — it cannot be read; bring it in once the camera has settled (after the move lands)`, el.at, v > 2 * MOTION.labelFast ? 'warn' : 'hint');
  }

  // ---- drawing speed ----
  const lines = scene.mapEls.flatMap((el) => (el.lines ? el.lines : el.metric && el.drawSpan?.() ? [el] : []));
  for (const ln of lines) {
    const d = ln.drawSpan?.();
    if (!d || !ln.headAt) continue;
    const vs = [];
    for (let i = frame(d.at); i <= frame(Math.min(D, d.at + d.dur)); i++) {
      const h0 = ln.headAt(T(i)), h1 = ln.headAt(T(i + 1));
      const p = scr(i, h0[0], h0[1]), q = scr(i + 1, h1[0], h1[1]);
      vs.push({ i, v: p && q ? (Math.hypot(q[0] - p[0], q[1] - p[1]) * fps) / W0 : 0 });
    }
    const fast = runs(vs.map((x) => x.v > MOTION.draw)).filter(([a, b]) => (b - a + 1) * dt >= MOTION.fastFor);
    if (!fast.length) continue;
    let top = vs[fast[0][0]];
    for (const [a, b] of fast) for (let j = a; j <= b; j++) if (vs[j].v > top.v) top = vs[j];
    const lvl = top.v > MOTION.drawWarn ? 'warn' : 'hint';
    note('drawfast:' + (ln.id || id(ln)), `a line's head crosses the screen at ${top.v.toFixed(1)} frame-widths/s (draw ${f1(d.at)}–${f1(d.at + d.dur)}s) — the eye cannot follow it: give draw() dur ≈ ${Math.ceil(d.dur * (top.v / MOTION.draw) * 2) / 2}s, or follow/track it with the camera`, T(top.i), lvl);
  }

  // ---- crowding ----
  // movers and counters riding a line start with it by design (a race): they are not separate arrivals
  const doms = scene.domEls.filter((e) => num(e.at) && e.at < D && kindOf(e) !== 'MoverEl' && !e.o?.follow && !e.line).sort((a, b) => a.at - b.at);
  for (let i = 0; i < doms.length; ) {
    let j = i;
    while (j + 1 < doms.length && doms[j + 1].at - doms[i].at <= MOTION.crowdWithin) j++;
    if (j - i + 1 >= MOTION.crowd) note(`crowd:${i}`, `${j - i + 1} elements arrive together at ${f1(doms[i].at)}s (${doms.slice(i, j + 1).slice(0, 3).map(name).join(', ')}…) — stagger them 0.3–0.6 s apart so each one lands`, doms[i].at, 'hint');
    i = j + 1;
  }
  const screenTexts = scene.domEls.filter((e) => e.place && (isText(e) || e.o?.label) && num(e.at));
  for (const t of ctx.times(0.25)) {
    const on = screenTexts.filter((e) => t >= e.at && (!num(e.end) || t < e.end + e.outDur));
    if (on.length >= MOTION.texts) note('texts', `${on.length} separate texts on screen at once — one idea at a time: retire the older ones (end) before the next arrives`, t, 'hint');
  }

  // ---- dead air ----
  const busy = union([...els.flatMap(arrive), ...runs(Array.from(speed, (v) => v > MOTION.moving * 2)).map(([a, b]) => [T(a), T(b + 1)])]);
  for (let k = 0; k < busy.length; k++) {
    const a = k ? busy[k - 1][1] : 0, b = busy[k][0];
    if (b - a >= MOTION.deadAir && b < D) {
      note(`dead:${k}`, `nothing arrives, draws or moves for ${(b - a).toFixed(1)}s while more is to come — tighten the timeline (bring ${f1(b)}s earlier) or give the hold a slow move`, a, 'hint');
      note(`dead:${k}`, '', b, 'hint');
    }
  }

  // ---- one accent ----
  const hues = [];
  for (const el of els) {
    if (/Choropleth|Legend|Ramp|Hexbin|Heat/.test(kindOf(el)) || el._stops) continue;
    for (const c of [el.o?.color, ...(el.lines || []).map((l) => (l._stops ? null : l.o?.color))]) {
      if (typeof c !== 'string') continue;
      let r, g, b;
      try { [r, g, b] = parse(c); } catch { continue; }
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
      if (sat < 0.4 || mx < 70) continue; // neutrals and dark tints are not accents
      const d = mx - mn;
      let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
      if (!hues.some((x) => Math.min(Math.abs(x - h), 360 - Math.abs(x - h)) < 22)) hues.push(h);
    }
  }
  if (hues.length > MOTION.accents && !scene.domEls.some((e) => kindOf(e) === 'LegendEl')) note('accents', `${hues.length} different saturated colours across the elements — keep one accent (plus neutrals); a second only when it encodes something, with a legend`, 0, 'hint');
}
