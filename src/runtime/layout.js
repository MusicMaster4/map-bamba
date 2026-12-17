// Automatic label placement: every pin created without `side` gets the side (right, left, top,
// bottom) where its label is clearest over its whole life on screen — not only at the moment it
// appears, so a label does not end up on another one after the camera moves.
//
// A side is scored at the moment the label settles (half the weight) and at up to five moments
// spread over the rest of its life (the other half), each with the camera where it is then. At each
// moment it pays for: running out of the frame (heavily) or into the safe margin (lightly, and only
// where the point rests: one the camera is carrying past is only passing through), covering labels
// already placed or fixed, screen text, the credit line, other pins' dots and movers. Another side
// must be clearly better than `right` to win (labels in a row stay in a row). Drawn lines are left out
// on purpose: weighing them split the tidy row of labels along a route into left/right zig-zags.
// Runs once, after mount (fonts loaded, so labels have their real size): one camera jump per sample
// moment, shared by all pins; ~10–25 ms for 30 pins.
const SIDES = ['right', 'left', 'top', 'bottom'];
const STEP = 0.5;    // sample grid for the rest of a label's life (s)
const LATER = 5;     // at most this many later moments per label
const MOVING = 140;  // px/s: a point moving faster than this is being carried by the camera
const inter = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

export function layoutPins(scene) {
  const pins = scene.domEls.filter((e) => e.autoSide && e.lab).sort((a, b) => a.at - b.at);
  if (!pins.length) return;
  const D = scene.duration, W = scene.width, H = scene.height, u = scene.overlay.u, M = (scene.cfg.margin ?? 72) * u;
  const root = scene.overlay.root.getBoundingClientRect(), k = W / (root.width || W);
  const alive = (q, t) => q.at <= t && (q.end === null || t < q.end + (q.outDur || 0));

  // label sizes (auto pins) and label boxes relative to the point (pins with a fixed side or offset), measured once
  const fixed = scene.domEls.filter((e) => e.lab && e.lnglat && !e.autoSide);
  for (const p of [...pins, ...fixed]) p.el.style.display = '';
  const size = new Map(), rel = new Map();
  for (const p of pins) { const r = p.inner.getBoundingClientRect(); size.set(p, [r.width * k, r.height * k]); }
  for (const p of fixed) {
    const o = p.el.getBoundingClientRect(), r = p.inner.getBoundingClientRect();
    if (r.width) rel.set(p, [(r.left - o.left) * k, (r.top - o.top) * k, (r.right - o.left) * k, (r.bottom - o.top) * k]);
  }
  const credit = scene.overlay.post.querySelector('.credit');
  const cr = credit && credit.getBoundingClientRect();
  const creditBox = cr && cr.width ? [(cr.left - root.left) * k - 6 * u, (cr.top - root.top) * k - 6 * u, (cr.right - root.left) * k + 6 * u, (cr.bottom - root.top) * k + 6 * u] : null;

  // the moments each label is judged at: its settle time, then a few spread over the rest of its life
  const plan = new Map();
  for (const p of pins) {
    const t0 = Math.min(D - 0.01, p.at + p.dur), t1 = Math.min(D - 0.01, p.end === null ? D : p.end);
    const grid = [];
    for (let t = Math.ceil((t0 + 0.25) / STEP) * STEP; t <= t1; t += STEP) grid.push(+t.toFixed(3));
    const later = grid.length <= LATER ? grid : Array.from({ length: LATER }, (_, i) => grid[Math.round(((i + 1) * (grid.length - 1)) / LATER)]);
    plan.set(p, [[+t0.toFixed(3), 0.5], ...[...new Set(later)].map((t, _, a) => [t, 0.5 / a.length])]);
  }
  const settle = (p) => plan.get(p)[0][0], nudge = (t) => +(t + 0.2).toFixed(3); // a second look just after settling: is the point moving?

  // per moment, one camera jump: every anchor's screen position, the screen text boxes
  const anchored = scene.domEls.filter((e) => e.el && scene.overlay.geo.contains(e.el) && (e.lnglat || (e.line && typeof e.frac === 'function')));
  const screenEls = scene.domEls.some((e) => e.place);
  const at = new Map();
  const moments = [...plan.values()].flat().map((x) => x[0]).concat(pins.map((p) => nudge(settle(p))).filter((t) => t < D));
  for (const t of [...new Set(moments)].sort((a, b) => a - b)) {
    scene._applyCamera(t);
    const pos = new Map();
    for (const e of anchored) {
      if (!alive(e, t)) continue;
      const ll = e.lnglat || e.line.metric.at(e.frac(t));
      const c = scene.project(ll, e.o?.alt || 0);
      if (c.visible) pos.set(e, c);
    }
    at.set(t, { pos, screen: screenEls ? scene._screenBoxes(t).map((b) => b.box) : [] });
  }

  const sideOf = new Map();
  const labelBox = (q, c) => {
    const s = sideOf.get(q);
    if (s) { const [w, hh] = size.get(q), b = q.box(s, w, hh); return [c.x + b[0], c.y + b[1], c.x + b[2], c.y + b[3]]; }
    const r = rel.get(q);
    return r ? [c.x + r[0], c.y + r[1], c.x + r[2], c.y + r[3]] : null;
  };
  const P = scene.overlay.picture || [0, 0, W, H]; // the frame, minus letterbox bars
  const safe = [P[0] + M, P[1] + M, P[2] - M, P[3] - M], edge = [P[0] + 24 * u, P[1] + 24 * u, P[2] - 24 * u, P[3] - 24 * u];

  for (const pin of pins) {
    const [w, hh] = size.get(pin);
    const score = [0, 0, 0, 0];
    for (const [t, wt] of plan.get(pin)) {
      const S = at.get(t), p = S.pos.get(pin);
      if (!p || p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue; // the place is not on screen then: its label does not matter
      const p2 = t === settle(pin) ? at.get(nudge(t))?.pos.get(pin) : null;
      const resting = !p2 || Math.hypot(p2.x - p.x, p2.y - p.y) / 0.2 < MOVING;
      const obstacles = [...S.screen];
      if (creditBox) obstacles.push(creditBox);
      const dots = [];
      for (const [q, c] of S.pos) {
        if (q === pin) continue;
        if (sideOf.has(q) || rel.has(q)) { const b = labelBox(q, c); if (b) obstacles.push([b[0] - 6 * u, b[1] - 4 * u, b[2] + 6 * u, b[3] + 4 * u]); }
        if (q.o?.kind !== 'none') { const r = (q.line ? 18 : 14) * u; dots.push([c.x - r, c.y - r, c.x + r, c.y + r]); }
      }
      SIDES.forEach((side, i) => {
        const b = pin.box(side, w, hh), box = [p.x + b[0], p.y + b[1], p.x + b[2], p.y + b[3]], A = w * hh;
        let s = (A - inter(box, edge)) * 6 + (resting ? (A - inter(box, safe)) * 0.5 : 0);
        for (const o of obstacles) s += inter(box, o) * 3;
        for (const o of dots) s += inter(box, o) * 2;
        score[i] += s * wt;
      });
    }
    // another side must be clearly better to win: grazing a dot for a moment is no reason to leave `right`
    const tol = 0.03 * w * hh;
    let best = 0;
    for (let i = 1; i < 4; i++) if (score[i] + tol < score[best]) best = i;
    pin.setSide(SIDES[best]);
    pin._w = w; pin._h = hh;
    sideOf.set(pin, SIDES[best]);
  }
}
