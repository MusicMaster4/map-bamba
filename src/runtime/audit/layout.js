// Layout checks: geo-anchored labels against each other, the frame edge, the safe margin, the
// credit line and everything else drawn on the map; elements that can never be seen.
//
// Written against the element conventions, not class names, so new devices are covered:
//   geo-anchored element = a DOM element whose root `el` lives in overlay.geo; its anchor is
//   `lnglat` (or `line` + `frac(t)` for things riding a line); its words live in `inner` / `lab` /
//   `label` (or a descendant whose class names a label, note or text) when it has `text`;
//   its marker is `dot` (a pin's dot, a ping's centre) or `ic` (a mover's icon).
// A finding must last (several samples in a row) before it is reported: a camera move that carries a
// label across the frame edge, or a mover that slides under a label for a moment, is not a problem.
const STEP = 0.5;
const SEEN = 0.3;       // below this opacity an element is mid-fade: not judged
const MOVING = 140;     // px/s: an anchor moving faster than this is being carried by the camera

const isNode = (x) => x && typeof x === 'object' && x.nodeType === 1;
const shrink = (b, k) => { const dx = (b[2] - b[0]) * k, dy = (b[3] - b[1]) * k; return [b[0] + dx, b[1] + dy, b[2] - dx, b[3] - dy]; };
const inside = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
const op = (n) => { const v = n.style.opacity; return v === '' ? 1 : +v; };

/** The node that holds an element's words (null when it has none). */
export function textNode(e) {
  if (e.text == null || e.text === '' || !e.el) return null;
  for (const k of ['inner', 'lab', 'label', 'labelEl', 'textEl', 'noteEl', 'note']) if (isNode(e[k])) return e[k];
  return e.el.querySelector('[class*="label"], [class*="note"], [class*="text"]') || e.el;
}
/** Opacity a node is seen at (its own and its ancestors' up to the element's root; its first child too, for staged reveals). 0 when hidden. */
function alpha(node, root) {
  let a = 1;
  for (let n = node; n; n = n.parentElement) {
    if (n.style.display === 'none') return 0;
    a *= op(n);
    if (n === root) break;
  }
  const c = node.firstElementChild;
  return c && c.style.opacity !== '' ? a * op(c) : a;
}

export default function layout(ctx) {
  const { scene, D, W, H, note, inter, area, id } = ctx;
  // a bare pin has no words to quote: say where it is
  const name = (e) => { const n = ctx.name(e); return e.lnglat && !/"/.test(n) ? `${n} at [${e.lnglat[0].toFixed(3)}, ${e.lnglat[1].toFixed(3)}]` : n; };
  const ov = scene.overlay, u = ov.u, M = (scene.cfg.margin ?? 72) * u, globe = !!scene.cfg.globe;

  // ---- elements that can never be seen (no sampling needed) ----
  for (const el of [...scene.domEls, ...scene.mapEls]) {
    if (typeof el.at !== 'number') continue;
    const who = scene.domEls.includes(el) ? name(el) : `a ${el.constructor.name.replace(/El$/, '').toLowerCase()} layer`;
    if (el.at >= D) note('late:' + id(el), `${who} starts at ${el.at.toFixed(1)}s, at or after the end of the ${D}s video — it is never seen: move it earlier or lengthen config.duration`, Math.max(0, D - 0.01), 'error');
    else if (el.end != null && el.end <= el.at) note('gone:' + id(el), `${who} ends (${el.end.toFixed(1)}s) before it starts (${el.at.toFixed(1)}s) — it is never seen: fix its end`, el.at, 'error');
  }

  const geo = scene.domEls.filter((e) => e.el && !e.place && ov.geo.contains(e.el));
  if (!geo.length) return;
  const anchorOf = (e, t) => (e.lnglat ? e.lnglat : e.line && typeof e.frac === 'function' ? e.line.metric.at(e.frac(t)) : null);
  const life = (e) => [e.at, e.end == null ? D : Math.min(D, e.end + (e.outDur || 0))];
  const texts = geo.map((e) => [e, textNode(e)]).filter((x) => x[1]);
  const textOf = new Map(texts);
  const marked = new Set(geo.filter((e) => isNode(e.dot) || isNode(e.ic) || (e.rings && e.lnglat)));
  const lines = scene.mapEls.filter((l) => l.drawSpan?.() && l.headAt);
  const credit = ov.post.querySelector('.credit');

  // sample times: a regular grid plus the moment each label has settled
  const ts = ctx.times(STEP);
  for (const [e] of texts) if (e.at + e.dur < D) ts.push(+(e.at + (e.dur || 0)).toFixed(4));
  ts.sort((a, b) => a - b);
  const times = ts.filter((t, i) => i === 0 || t - ts[i - 1] > 0.02);
  const grid = new Set(ctx.times(STEP)); // on-screen time is counted on the regular grid only

  // hits accumulate per key; only runs that last are reported (see flush)
  const hits = new Map();
  const hit = (key, t, msg, level, sev = 0) => {
    const h = hits.get(key) || { ts: [], msg, level, sev: -1 };
    h.ts.push(t);
    if (sev > h.sev) { h.sev = sev; h.msg = msg; }
    if (level === 'error') h.level = 'error';
    hits.set(key, h);
  };
  const flush = (key, minDur) => {
    const h = hits.get(key);
    if (!h) return;
    let a = h.ts[0], p = a, ok = [];
    const run = () => { if (p - a + STEP >= minDur - 1e-6) ok.push(a, p); };
    for (const t of h.ts.slice(1)) { if (t - p > STEP + 0.05) { run(); a = t; } p = t; }
    run();
    for (const t of ok) note(key, h.msg, t, h.level);
    return ok.length > 0;
  };

  const prev = new Map(); // element → { t, x, y } of the last sample, to tell a resting anchor from a carried one
  const seen = new Map(); // element → { n, on, far } samples alive / on screen / behind the globe
  const creditBox = credit ? ctx.rect(credit) : null;

  for (const t of times) {
    const { screen } = ctx.frame(t);
    const labels = [], marks = [];

    for (const e of geo) {
      const [a, b] = life(e);
      if (t < a || t >= b) continue;
      const ll = anchorOf(e, t);
      const c = ll ? scene.project(ll, e.o?.alt || 0) : null;
      const inFrame = c ? c.visible && c.x >= 0 && c.y >= 0 && c.x <= W && c.y <= H : true;
      let moving = false;
      if (c) {
        const q = prev.get(e);
        if (q && t > q.t) moving = Math.hypot(c.x - q.x, c.y - q.y) / (t - q.t) > MOVING;
        prev.set(e, { t, x: c.x, y: c.y });
        // on screen = settled, past its entrance and before its exit
        // counted from mid-entrance to the exit; a thing riding a line, over its trip only
        const rides = e.line && typeof e.frac === 'function' && !e.lnglat;
        if (grid.has(t) && t >= e.at + Math.min(e.dur || 0, 1) * 0.5 && (e.end == null || t < e.end) && !(rides && t > e.at + e.dur)) {
          const s = seen.get(e) || { n: 0, on: 0, far: 0 };
          s.n++;
          if (inFrame) s.on++;
          else if (globe && c.x >= 0 && c.y >= 0 && c.x <= W && c.y <= H) s.far++;
          seen.set(e, s);
        }
      }
      const tn = textOf.get(e);
      if (tn && inFrame && alpha(tn, e.el) >= SEEN) {
        const box = ctx.rect(tn);
        if (box) labels.push({ e, box, c, moving });
      }
      if (marked.has(e) && inFrame && op(e.el) >= SEEN && e.el.style.display !== 'none') {
        let box = null;
        if (isNode(e.dot) && op(e.dot) >= SEEN) box = ctx.rect(e.dot);
        else if (isNode(e.ic)) { const r = ctx.rect(e.ic.firstElementChild || e.ic); box = r && shrink(r, 0.25); }
        if (!box && c) box = [c.x - 4 * u, c.y - 4 * u, c.x + 4 * u, c.y + 4 * u];
        if (box) marks.push({ e, box, c, kind: isNode(e.ic) ? 'mover' : e.rings && !e.lab ? 'ping' : 'dot' });
      }
    }

    // a label and the frame: cut by the edge (error), inside the safe margin (hint) — judged at rest only
    for (const L of labels) {
      if (L.moving) continue;
      const b = L.box, P = ctx.picture, over = Math.max(P[0] - b[0], P[1] - b[1], b[2] - P[2], b[3] - P[3]);
      if (over > 2) hit('lcut:' + id(L.e), t, `${name(L.e)}: the label runs ${Math.round(over)}px off the frame while its place is on screen — give it another side, or frame the camera wider`, 'error', over);
      else {
        const inM = Math.max(P[0] + M - b[0], P[1] + M - b[1], b[2] - (P[2] - M), b[3] - (P[3] - M));
        if (inM > M * 0.45) hit('lmar:' + id(L.e), t, `${name(L.e)}: the label sits ${Math.round(inM)}px inside the safe margin (${Math.round(M)}px) — it crowds the edge; another side or a wider frame gives it air`, 'hint', inM);
      }
    }
    // label against label (each pair once; labels are few — pins, not points)
    const tight = labels.map((L) => shrink(L.box, 0.08)); // ignore the leading above and below the letters
    for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
      const A = tight[i], B = tight[j];
      if (A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]) continue;
      const k = inter(A, B) / Math.min(area(A), area(B));
      if (k < 0.04) continue;
      const [p, q] = id(labels[i].e) < id(labels[j].e) ? [labels[i].e, labels[j].e] : [labels[j].e, labels[i].e];
      hit(`ll:${id(p)}:${id(q)}`, t, `${name(p)} and ${name(q)}: the labels overlap (${Math.round(k * 100)}% of the smaller one) — give one a side or an offset, end one sooner, or zoom in`, k > 0.5 ? 'error' : 'warn', k);
    }
    // a label over somebody else's marker: another pin's dot, a ping's centre, a mover
    for (const L of labels) for (const K of marks) {
      if (K.e === L.e) continue;
      if (L.c && K.c && Math.hypot(L.c.x - K.c.x, L.c.y - K.c.y) < 10 * u) continue; // the label names this very marker (a ping under its own label)
      const kb = shrink(K.box, 0.15);
      if (inter(L.box, kb) < 0.3 * area(kb)) continue;
      const what = K.kind === 'mover' ? `the ${name(K.e)}` : K.kind === 'ping' ? `the centre of a ping` : `the dot of ${name(K.e)}`;
      hit(`ld:${id(L.e)}:${id(K.e)}`, t, `${name(L.e)}: the label covers ${what} — move the label to another side or give it an offset`, 'warn');
    }
    // two dots on top of each other: at this zoom they are one place
    const dots = marks.filter((K) => K.kind === 'dot');
    for (let i = 0; i < dots.length; i++) for (let j = i + 1; j < dots.length; j++) {
      const A = dots[i].box, B = dots[j].box;
      if (inter(A, B) > 0.4 * Math.min(area(A), area(B))) hit(`dd:${id(dots[i].e)}:${id(dots[j].e)}`, t, `${name(dots[i].e)} and ${name(dots[j].e)}: their dots sit on top of each other — at this zoom they are one place: zoom in, or keep one`, 'warn');
    }
    // a drawing line's head hidden under a label
    for (const l of lines) {
      const d = l.drawSpan();
      if (t < d.at || t > d.at + d.dur) continue;
      const c = scene.project(l.headAt(t));
      for (const L of labels) if (inside(shrink(L.box, 0.05), c.x, c.y)) hit(`lh:${id(l)}:${id(L.e)}`, t, `a line draws its head under the label of ${name(L.e)} — the eye loses the line there: bring the label in after the line passes, or give it another side`, 'hint');
    }
    // the credit line (© OpenStreetMap, bottom right)
    if (creditBox) {
      const cb = [creditBox[0] - 4 * u, creditBox[1] - 4 * u, creditBox[2] + 4 * u, creditBox[3] + 4 * u];
      for (const L of labels) if (inter(L.box, cb) > 0.15 * area(creditBox)) hit('lcr:' + id(L.e), t, `${name(L.e)}: the label sits on the credit line (bottom right) — another side, or frame the camera so the place is not in that corner`, 'warn');
      for (const { el, box } of screen) if (inter(box, cb) > 0.15 * area(creditBox)) hit('scr:' + id(el), t, `${name(el)} covers the credit line (bottom right) — move it up or to another corner`, 'warn');
    }
  }

  const MIN = { lcut: 1, lmar: 1.5, ll: 1, ld: 1, dd: 1, lh: 1, lcr: 1, scr: 0.5 };
  const kindOf = (k) => k.slice(0, k.indexOf(':'));
  const told = new Set();
  for (const k of hits.keys()) if (kindOf(k) !== 'lmar' && flush(k, MIN[kindOf(k)] ?? 1)) told.add(k);
  // a label already reported as cut, or on the credit line, needs no margin hint on top
  for (const k of hits.keys()) if (kindOf(k) === 'lmar' && !told.has('lcut' + k.slice(4)) && !told.has('lcr' + k.slice(4))) flush(k, MIN.lmar);

  // ---- on screen too little: things the camera never (or barely) shows ----
  for (const e of geo) {
    const s = seen.get(e);
    if (!s || s.n < 2) continue;
    const [a, b] = life(e), shown = s.on * STEP;
    const mover = isNode(e.ic) || (e.line && typeof e.frac === 'function' && !e.lnglat);
    if (s.on === 0) {
      const why = globe && s.far === s.n ? 'always on the far side of the globe' : 'never inside the frame';
      note('never:' + id(e), `${name(e)} is ${why} during its ${(b - a).toFixed(1)}s — the viewer never sees it: point the camera at it, or drop it`, a, 'error');
    } else if (mover && s.on / s.n < 0.5) {
      note('moff:' + id(e), `${name(e)} travels outside the frame for ${Math.round((1 - s.on / s.n) * 100)}% of its trip — follow it (camera.track / follow) or fit the camera to the line`, a, 'warn');
    } else if (!mover && shown < 1.5 && (e.text || e.lab) && s.n * STEP >= 2.5) {
      note('brief:' + id(e), `${name(e)} is on screen for only ~${shown.toFixed(1)}s of its ${(b - a).toFixed(1)}s — the camera leaves before it can be read: hold the shot longer, or bring it in earlier`, a, 'warn');
    }
  }
}
