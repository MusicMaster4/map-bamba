// Machine check of a scene: `bamba check`. No image has to be read to know that something is wrong.
//
// Each module is `(ctx) => void` (or async) and reports through ctx.note(). Findings have a level:
//   error — plainly broken on screen (text cut by the frame, an element that never shows)
//   warn  — very likely looks wrong (overlaps, an unreadable flash of text, a whip of the camera)
//   hint  — taste: worth a look, fine to ignore
// A finding repeated over consecutive samples is merged into one line with a time range.
import * as data from '../data.js';
import core from './core.js';
import layout from './layout.js';
import motion from './motion.js';
import pixels from './pixels.js';

export const LEVELS = ['error', 'warn', 'hint'];
const inter = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);

/** Readable name of an element for a message: `pin "Recife · km 12"`, `counter "km"`, `ping`. */
export function nameOf(el) {
  const kind = el.constructor.name.replace(/El$/, '').toLowerCase();
  if (kind === 'mover') return `mover (${String(el.o.icon).slice(0, 12)})`;
  const text = [el.text ?? el.o?.label, el.o?.sub, kind === 'counter' ? el.o?.unit : null].filter((x) => x != null && x !== '').join(' · ');
  return text ? `${kind} "${String(text).replace(/\n/g, ' ').slice(0, 44)}"` : kind; // a ping or a bare pin has no text to quote
}

export function makeCtx(scene, opts = {}) {
  const found = new Map();
  const ctx = {
    scene, opts, found, inter, area, name: nameOf,
    D: scene.duration, W: scene.width, H: scene.height, fps: scene.fps,
    /** The visible picture [x0, y0, x1, y1] in stage px: the frame, minus the letterbox bars when post.letterbox is on. */
    picture: scene.overlay.picture || [0, 0, scene.width, scene.height],
    /** Stable id of an element, for finding keys. */
    id: (el) => { const i = scene.domEls.indexOf(el); return i >= 0 ? 'd' + i : 'm' + scene.mapEls.indexOf(el); },
    /**
     * Report a finding. `key` identifies it (same key at consecutive sample times = one finding with a
     * time range); `t` is the time it was seen at; level: 'error' | 'warn' | 'hint'.
     */
    note(key, msg, t, level = 'warn') {
      if (!LEVELS.includes(level)) throw new Error(`audit: unknown level "${level}"`);
      const f = found.get(key) || { key, msg, level, a: t, b: t };
      f.a = Math.min(f.a, t); f.b = Math.max(f.b, t);
      found.set(key, f);
    },
    /** Sample times across the video: 0.25, 0.75, … (step s). */
    times(step = 0.5) { const out = []; for (let t = step / 2; t < scene.duration; t += step) out.push(+t.toFixed(4)); return out; },
    /** Put the camera at time t (no map draw): after this, scene.project() answers for t. Returns the camera state. */
    camera(t) { return scene._applyCamera(t); },
    /** Stage-px box [x0, y0, x1, y1] of a DOM node as currently laid out (null when it has no size / is hidden). */
    rect(node) {
      if (!node) return null;
      const o = scene.overlay.root.getBoundingClientRect(), k = scene.width / (o.width || scene.width), r = node.getBoundingClientRect();
      return r.width && r.height ? [(r.left - o.left) * k, (r.top - o.top) * k, (r.right - o.left) * k, (r.bottom - o.top) * k] : null;
    },
    /**
     * Lay the whole overlay out for time t: camera applied, every DOM element updated. Returns
     * { t, screen: [{ el, box }] } — the screen-anchored elements (text, counters, bars…) visible then.
     * Geo-anchored elements (pins, pings, movers, marks…) are updated too: measure them with ctx.rect(el.el).
     */
    frame(t) {
      scene._applyCamera(t);
      const screen = scene._screenBoxes(t);
      for (const el of scene.domEls) if (!el.place) el.update(t);
      return { t, screen };
    },
  };
  return ctx;
}

export async function runAudit(scene, opts = {}) {
  const ctx = makeCtx(scene, opts);
  for (const mod of [core, layout, motion]) await mod(ctx);
  if (opts.deep) await pixels(ctx);
  const findings = [...ctx.found.values()].sort((x, y) => LEVELS.indexOf(x.level) - LEVELS.indexOf(y.level) || x.a - y.a);
  const when = (f) => (f.b > f.a ? `${f.a.toFixed(1)}–${f.b.toFixed(1)}s` : `${f.a.toFixed(1)}s`);
  const issues = findings.map((f) => `${f.level.padEnd(5)}  ${when(f)}  ${f.msg}`);

  const timeline = [];
  for (const el of scene.domEls) timeline.push([el.at, `${el.at.toFixed(1)}${el.end != null ? '–' + el.end.toFixed(1) : ''}  ${nameOf(el)}`]);
  for (const el of scene.mapEls) { const d = el.drawSpan?.(); timeline.push([d ? d.at : el.at, d ? `${d.at.toFixed(1)}–${(d.at + d.dur).toFixed(1)}  line draws${el.km ? ' ' + Math.round(el.km) + ' km' : ''}` : `${el.at.toFixed(1)}${el.end != null ? '–' + el.end.toFixed(1) : ''}  ${el.constructor.name.replace('El', '').toLowerCase()}`]); }
  for (const sg of scene.camera.segs) timeline.push([sg.at, `${sg.at.toFixed(1)}–${(sg.at + sg.dur).toFixed(1)}  camera ${sg.label || sg.type}`]);
  timeline.sort((a, b) => a[0] - b[0]);
  return {
    issues, findings: findings.map((f) => ({ level: f.level, from: +f.a.toFixed(2), to: +f.b.toFixed(2), msg: f.msg, key: f.key })),
    timeline: timeline.map((x) => x[1]), places: data.resolved.map((p) => `"${p.q}" → ${p.name} [${p.lng}, ${p.lat}]`),
  };
}
