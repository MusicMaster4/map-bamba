// Deep checks (`bamba check --deep`): the ones that need pixels. A handful of low-resolution frames
// (the page runs at scale 0.5) are rendered and read back; nothing here runs during a render.
//
//   legibility — each piece of text against what is really behind it: the frame is composed twice,
//                once as is and once with the glyphs made transparent (halos, plates and scrims stay),
//                so the background is measured with everything the framework does to help.
//   over       — text sitting on the scene's own bright drawing (a line, an area edge, points).
//   empty      — the map is (almost) one flat colour: open ocean, beyond the data, tiles missing.
//   pops       — something appearing / vanishing in one frame. Each element's entrance and exit is
//                rendered in isolation: camera, map-label clock and every other element frozen, only
//                that element's time moving, so the camera and the rest of the scene cannot fake a pop.
//   frozen     — two frames 0.6 s apart that are identical.
//   balance    — a frame washed out by the overlay on a dark theme (hint).
//
// Everything is a pure function of the scene, so the report is the same on every run.

const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const relLum = (r, g, b) => 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b];
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const luma = (d, i) => (54 * d[i] + 183 * d[i + 1] + 19 * d[i + 2]) >> 8; // gamma-encoded, 0..255

/** Words in an element (the checks only look at text-bearing elements). */
const words = (el) => (el.el?.textContent || '').replace(/\s+/g, '');

export default async function pixels(ctx) {
  const { scene, D, W, H, fps, name, id } = ctx;
  const ov = scene.overlay, comp = ov.comp;
  const dbg = ctx.opts.pxdebug ? (window.__pxdebug = []) : null;
  const log = (...a) => dbg && dbg.push(a.join(' '));
  const started = performance.now();

  // --- findings: keep the worst message per key, report every time it was seen ---
  const acc = new Map();
  const report = (key, t, level, score, msg) => {
    const f = acc.get(key) || { key, level, score: -Infinity, msg, ts: [] };
    if (score > f.score) { f.score = score; f.msg = msg; f.level = level; }
    f.ts.push(t);
    acc.set(key, f);
  };

  // --- reading the map canvas (always possible) ---
  const small = document.createElement('canvas');
  small.width = 192; small.height = Math.round((192 * H) / W);
  const sctx = small.getContext('2d', { willReadFrequently: true });
  const readMap = () => { sctx.drawImage(scene.map.getCanvas(), 0, 0, small.width, small.height); return sctx.getImageData(0, 0, small.width, small.height).data; };
  const readComp = () => ov.ctx.getImageData(0, 0, comp.width, comp.height).data;
  const k = comp ? comp.width / W : 1; // stage px → canvas px
  // the map alone at the composed frame's size (what the scene draws, before halos and scrims)
  const full = comp ? Object.assign(document.createElement('canvas'), { width: comp.width, height: comp.height }) : null;
  const fctx = full?.getContext('2d', { willReadFrequently: true });
  const readMapFull = () => { fctx.drawImage(scene.map.getCanvas(), 0, 0, full.width, full.height); return fctx.getImageData(0, 0, full.width, full.height).data; };

  // the frame with the glyphs made transparent (text-shadow halos, plates, scrims all stay)
  let hideCss = document.getElementById('px-notext');
  if (!hideCss) { hideCss = document.createElement('style'); hideCss.id = 'px-notext'; hideCss.textContent = '.px-notext, .px-notext * { -webkit-text-fill-color: transparent !important; } .px-notext :is(.g-dot, .g-ring-fx, .g-stem, .g-foot, .g-leader, .g-knot) { visibility: hidden !important; }'; document.head.appendChild(hideCss); }
  const composeNoText = async () => { ov.root.classList.add('px-notext'); await ov.compose(); const d = readComp(); ov.root.classList.remove('px-notext'); return d; };

  if (!comp) note1('px:nocomp', 'deep check: no HTML-in-canvas in this browser, so the checks on the composed frame (text legibility, pops) were skipped — only the map was measured', 0, 'hint');
  function note1(key, msg, t, level) { ctx.note(key, msg, t, level); }

  // ---------------------------------------------------------------- sample times
  const texty = scene.domEls.filter((e) => e.el && words(e) && !/^(Transition|Spotlight|Ping|Mover)El$/.test(e.constructor.name));
  const fullIn = (e) => [e.at + (e.dur || 0) + 0.05, e.end != null ? e.end - 0.05 : D - 0.05];
  const n = Math.max(4, Math.min(10, Math.round(D / 2.5)));
  const times = new Set(scene.keyTimes(n).map((t) => +Math.max(0.05, Math.min(D - 0.05, t)).toFixed(2)));
  for (const e of texty) {
    const [a, b] = fullIn(e);
    if (b <= a || [...times].some((t) => t >= a && t <= b)) continue;
    times.add(+Math.min(b, a + 0.3).toFixed(2));
  }
  const T = [...times].sort((x, y) => x - y).filter((t, i, s) => i === 0 || t - s[i - 1] > 0.25).slice(0, 18);

  // ---------------------------------------------------------------- per sample time
  const frozenAt = new Set(T.filter((_, i) => i % 2 === 0).slice(0, 6));
  const emptyAt = [];
  /** The map alone (what is behind everything) is one flat colour. */
  function flat(t) {
    const m = readMap(), w = small.width, h = small.height;
    let s = 0, s2 = 0, g = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, l = luma(m, i);
      s += l; s2 += l * l;
      if (x + 1 < w) g += Math.abs(l - luma(m, i + 4));
      if (y + 1 < h) g += Math.abs(l - luma(m, i + 4 * w));
    }
    const N = w * h, sd = Math.sqrt(Math.max(0, s2 / N - (s / N) ** 2)), edge = g / N;
    log(`empty t=${t} sd=${sd.toFixed(2)} edge=${edge.toFixed(3)}`);
    return sd < 3 && edge < 0.4;
  }
  for (const t of T) {
    await scene.settle(t);
    if (flat(t)) emptyAt.push(t);
    if (!comp) {
      if (frozenAt.has(t)) await frozen(t, readMap);
      continue;
    }
    const A = readComp(), M = readMapFull();
    const B = await composeNoText();
    balance(t, A);
    for (const e of texty) {
      const [a, b] = fullIn(e);
      if (t < a || t > b) continue;
      legible(e, t, A, B, M);
    }
    if (frozenAt.has(t)) await frozen(t, readComp, A);
  }
  // empty frames: from each flat sample, walk out in 0.5 s steps to see how long it is held
  const spans = [];
  for (const t of emptyAt) {
    if (spans.some(([a, b]) => t >= a && t <= b)) continue;
    let a = t, b = t;
    while (a - 0.5 > 0 && b - a < 6) { await scene.seek(a - 0.5); if (!flat(a - 0.5)) break; a -= 0.5; }
    while (b + 0.5 < D && b - a < 6) { await scene.seek(b + 0.5); if (!flat(b + 0.5)) break; b += 0.5; }
    spans.push([a, b]);
  }
  spans.forEach(([a, b], i) => {
    const long = b - a >= 1.5;
    for (const t of [a, b]) note1('px:empty:' + i, `the map is almost one flat colour (open water, beyond the data, or tiles missing)${long ? ` for ${(b - a + 0.5).toFixed(1)}s` : ''} — reframe: zoom out, or put land / the subject in the shot`, t, long ? 'warn' : 'hint');
  });

  async function frozen(t, read, first) {
    const t2 = Math.min(D - 0.02, t + 0.6);
    if (t2 - t < 0.5) return;
    const a = first ? first.slice() : read().slice();
    await scene.seek(t2);
    const b = read();
    let diff = 0, max = 0;
    for (let i = 0; i < a.length; i += 4) { const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); diff += d; if (d > max) max = d; }
    log(`frozen t=${t} mean=${(diff / (a.length / 4)).toFixed(4)} max=${max}`);
    if (max <= 6) report('px:frozen', t, 'warn', 0, `measured: the picture does not change between ${t.toFixed(1)}s and ${t2.toFixed(1)}s (identical frames) — keep the camera alive (s.camera.drift / breathe) or have something arrive`);
  }

  function balance(t, A) {
    if (!scene.theme.dark) return;
    let s = 0, n = 0;
    for (let i = 0; i < A.length; i += 32) { s += luma(A, i); n++; }
    const m = s / n / 255;
    log(`balance t=${t} mean=${m.toFixed(3)}`);
    if (m > 0.36) report('px:bright', t, 'hint', m, `the frame is very bright for a dark theme (mean ${Math.round(m * 100)}%): a large fill or glow washes it out — lower the fill opacity or post.bloom`);
  }

  // ------------------------------------------------------------- legibility of one element at t
  function legible(e, t, A, B, M) {
    const node = e.inner || e.el;
    const r = ctx.rect(node);
    if (!r) { log(`leg t=${t} ${name(e)} skipped: no box`); return; }
    const cw = comp.width, ch = comp.height;
    const x0 = Math.max(0, Math.floor(r[0] * k)), y0 = Math.max(0, Math.floor(r[1] * k));
    const x1 = Math.min(cw, Math.ceil(r[2] * k)), y1 = Math.min(ch, Math.ceil(r[3] * k));
    if (x1 - x0 < 4 || y1 - y0 < 4) return;
    // glyph mask: where the frame changes when the glyphs are made transparent
    let mx0 = cw, my0 = ch, mx1 = -1, my1 = -1, cnt = 0;
    const diffs = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * cw + x) * 4;
      const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2]));
      if (d > 24) { cnt++; diffs.push(d << 20 | i >> 2); if (x < mx0) mx0 = x; if (x > mx1) mx1 = x; if (y < my0) my0 = y; if (y > my1) my1 = y; }
    }
    if (cnt < 12) {
      // no glyph shows although the element is fully in and opaque: the text is the colour of what is behind it
      let op = 1;
      for (let n = node; n && n !== ov.root; n = n.parentElement) op *= +getComputedStyle(n).opacity;
      log(`leg t=${t} ${name(e)} ${cnt} glyph px in [${x0},${y0},${x1},${y1}] opacity=${op.toFixed(2)}`);
      if (op < 0.9 || x1 - x0 < 12) return;
      const tn = [...node.querySelectorAll('*')].find((c) => c.childNodes.length && [...c.childNodes].some((x) => x.nodeType === 3 && x.data.trim())) || node;
      const m = /(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)/.exec(getComputedStyle(tn).color);
      let sL = 0, N = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * cw + x) * 4; sL += relLum(B[i], B[i + 1], B[i + 2]); N++; }
      const cr = m ? ratio(relLum(+m[1] | 0, +m[2] | 0, +m[3] | 0), sL / N) : 1;
      report('px:leg:' + id(e), t, 'warn', 20, `${name(e)} is practically invisible: its text colour is the colour of the background behind it (contrast ${cr.toFixed(1)}:1) — use the theme's fg (drop the color option) or a colour far lighter/darker than the map there`);
      return;
    }
    // text colour: the glyph cores (the 15 % of mask pixels that changed most), as rendered
    diffs.sort((p, q) => q - p);
    let tr = 0, tg = 0, tb = 0;
    const core = Math.max(4, Math.floor(diffs.length * 0.15));
    for (let j = 0; j < core; j++) { const i = (diffs[j] & 0xfffff) * 4; tr += A[i]; tg += A[i + 1]; tb += A[i + 2]; }
    const Lt = relLum(Math.round(tr / core), Math.round(tg / core), Math.round(tb / core)), Yt = (54 * tr + 183 * tg + 19 * tb) / core / 256;
    // background box: the glyphs' bounds, a little padded
    const pad = 2;
    const bx0 = Math.max(0, mx0 - pad), by0 = Math.max(0, my0 - pad), bx1 = Math.min(cw - 1, mx1 + pad), by1 = Math.min(ch - 1, my1 + pad);
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
    let sL = 0, sY = 0, sY2 = 0, grad = 0, N = 0, sat = 0;
    const cell = Math.max(6, Math.min(16, bh)), ncx = Math.ceil(bw / cell), ncy = Math.ceil(bh / cell);
    const cL = new Float64Array(ncx * ncy), cN = new Uint32Array(ncx * ncy), hist = new Uint32Array(256);
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const i = (y * cw + x) * 4, L = relLum(B[i], B[i + 1], B[i + 2]), Y = luma(B, i);
      sL += L; sY += Y; sY2 += Y * Y; N++; hist[luma(M, i)]++;
      if (x < bx1) grad += Math.abs(Y - luma(B, i + 4));
      if (y < by1) grad += Math.abs(Y - luma(B, i + 4 * cw));
      const c = ((y - by0) / cell | 0) * ncx + ((x - bx0) / cell | 0); cL[c] += L; cN[c]++;
    }
    // the scene's own drawing under the text: saturated pixels clearly brighter than the box's typical
    // background (a glowing line or edge on the map; a label inside a filled area is not "on" anything)
    let med = 0;
    for (let run = 0; med < 255; med++) { run += hist[med]; if (run >= N / 2) break; }
    const hot = new Uint8Array(bw * bh);
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const i = (y * cw + x) * 4, mx = Math.max(M[i], M[i + 1], M[i + 2]), mn = Math.min(M[i], M[i + 1], M[i + 2]);
      if (mx > 110 && (mx - mn) / mx > 0.42 && luma(M, i) > med + 35) { sat++; hot[(y - by0) * bw + x - bx0] = 1; }
    }
    // thin (a line, an edge, dots) rather than a region: the flagged pixels' typical run length across
    // rows or down columns is short (a region spans the box both ways)
    let runs = [0, 0], cnts = [0, 0];
    for (let y = 0; y < bh; y++) for (let x = 0, r = 0; x <= bw; x++) { if (x < bw && hot[y * bw + x]) r++; else if (r) { runs[0] += r * r; cnts[0] += r; r = 0; } }
    for (let x = 0; x < bw; x++) for (let y = 0, r = 0; y <= bh; y++) { if (y < bh && hot[y * bw + x]) r++; else if (r) { runs[1] += r * r; cnts[1] += r; r = 0; } }
    const run = Math.min(runs[0] / Math.max(1, cnts[0]), runs[1] / Math.max(1, cnts[1])); // pixel-weighted mean run
    const thin = run / k; // in stage px
    const Lb = sL / N, Yb = sY / N, sdY = Math.sqrt(Math.max(0, sY2 / N - Yb * Yb)), edge = grad / N;
    const crMean = ratio(Lt, Lb);
    let crWorst = Infinity;
    for (let c = 0; c < cL.length; c++) if (cN[c] > cell * cell * 0.4) crWorst = Math.min(crWorst, ratio(Lt, cL[c] / cN[c]));
    if (!isFinite(crWorst)) crWorst = crMean;
    const sig = Math.abs(Yt - Yb), busy = (sdY + edge) / Math.max(8, sig), satF = sat / N;
    log(`leg t=${t} ${name(e)} cnt=${cnt} Yt=${Yt.toFixed(0)} Yb=${Yb.toFixed(0)} cr=${crMean.toFixed(2)} worst=${crWorst.toFixed(2)} sd=${sdY.toFixed(1)} edge=${edge.toFixed(1)} busy=${busy.toFixed(2)} sat=${satF.toFixed(3)} run=${thin.toFixed(1)}`);
    const pin = !!e.lnglat;
    const where = pin ? 'give it another side, turn map labels down (config.labels), or move it off the busy part' : `give it another pos or a stronger scrim (config.scrim: 0.6)`;
    const hard = crWorst < 1.8 || crMean < 2.4, busyBad = busy > 0.75 && crMean < 5;
    if (hard || busyBad) {
      const why = hard ? `text/background contrast ${crMean.toFixed(1)}:1${crWorst < crMean - 0.15 ? ` (${crWorst.toFixed(1)}:1 in its worst part)` : ''}` : `the background under it is busy (${Math.round(busy * 100)}% of the text's own contrast)`;
      report('px:leg:' + id(e), t, 'warn', (hard ? 10 - crWorst : 0) + busy, `${name(e)} is hard to read: ${why} — ${where}`);
    }
    // still readable (halo, contrast) → a hint; crowded or dim as well → a warning
    if (satF > 0.08 && thin < 12) report('px:over:' + id(e), t, satF >= 0.2 || crWorst < 4 ? 'warn' : 'hint', satF, `${name(e)} sits on the scene's own drawing (${Math.round(satF * 100)}% of its box is bright accent: a line, an area edge or points) — ${pin ? 'give it another side or an offset' : 'move it to another pos'}`);
  }

  // ---------------------------------------------------------------------------- pops
  if (comp) await pops();

  async function pops() {
    const cuts = scene.camera.segs.filter((s) => s.dur < 0.05).map((s) => s.at);
    const els = [...scene.domEls, ...scene.mapEls].filter((e) => typeof e.at === 'number' && !/^(Transition)El$/.test(e.constructor.name));
    const bounds = [];
    for (const e of els) {
      const dur = typeof e.dur === 'number' ? e.dur : 0;
      if (e.at > 1 / fps && e.at < D - 0.1) bounds.push({ e, a: e.at, full: e.at + dur, dir: 'in' });
      if (e.end != null && e.end > 0.1 && e.end < D - 0.1) bounds.push({ e, a: e.end, full: e.end + (e.outDur ?? 0.6), dir: 'out' });
    }
    // DOM text first (the most visible), then the rest; a cap keeps the cost bounded on dense scenes
    const pri = (b) => (texty.includes(b.e) ? 0 : scene.domEls.includes(b.e) ? 1 : 2);
    const todo = bounds.filter((b) => !cuts.some((c) => Math.abs(c - b.a) < 2 / fps)).sort((x, y) => pri(x) - pri(y) || x.a - y.a).slice(0, 40);
    const step = 2; // read every other pixel: enough for a pop
    const lum = (d) => { const cw = comp.width, ch = comp.height, w = cw / step | 0, h = ch / step | 0, o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = luma(d, ((y * step) * cw + x * step) * 4); return o; };
    const W2 = comp.width / step | 0;
    const dif = (p, q) => { let s = 0; for (let i = 0; i < p.length; i++) { const d = Math.abs(p[i] - q[i]); if (d > 6) s += d; } return s; };
    const camState = scene.camera.state;
    const bld = scene._bldg;
    try {
      scene._bldg = null;
      for (const b of todo) {
        const { e, a } = b;
        const tc = a;
        scene.camera.state = (t) => camState.call(scene.camera, tc); // camera frozen at the boundary
        // own `update` / `dom` properties are left alone (patching them could not be undone cleanly)
        const frozenEls = [...scene.domEls, ...scene.mapEls].filter((x) => x !== e && !Object.hasOwn(x, 'update') && !Object.hasOwn(x, 'dom'));
        for (const x of frozenEls) {
          const u = Object.getPrototypeOf(x).update, dm = Object.getPrototypeOf(x).dom;
          x.update = (t, ...r) => u.call(x, tc, ...r);
          if (dm) x.dom = (t, ...r) => dm.call(x, tc, ...r);
        }
        try {
          const at = (te) => scene.seek(Math.max(0, Math.min(D, te)), tc).then(() => lum(readComp()));
          await at(a - 0.5 / fps); // camera move + tiles: a throwaway frame
          const f0 = await at(a - 0.5 / fps);
          const fs = [f0];
          for (let j = 0; j < 3; j++) fs.push(await at(a + (j + 0.5) / fps));
          const fEnd = await at(Math.max(b.full + 0.05, a + 3.5 / fps));
          // the element's full change: to its settled state, or its peak (a ping is gone again by then)
          let total = dif(f0, fEnd);
          for (let j = 1; j < fs.length; j++) total = Math.max(total, dif(f0, fs[j]));
          let best = 0, bj = 0;
          for (let j = 0; j + 1 < fs.length; j++) { const d = dif(fs[j], fs[j + 1]); if (d > best) { best = d; bj = j; } }
          const share = total > 0 ? best / total : 0;
          const minTotal = 255 * 60; // the change must be worth at least ~60 full-contrast pixels at this size
          log(`pop ${b.dir} ${a.toFixed(2)} ${name(e)} total=${(total / 255).toFixed(0)} best=${(best / 255).toFixed(0)} share=${share.toFixed(2)}`);
          if (total < minTotal || share < 0.7) continue;
          // where: the bounds of the pixels that jumped
          const p = fs[bj], q = fs[bj + 1];
          let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
          for (let i = 0; i < p.length; i++) if (Math.abs(p[i] - q[i]) > 24) { const x = i % W2, y = (i / W2) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          const s = step / k, cx = Math.round(((x0 + x1) / 2) * s), cy = Math.round(((y0 + y1) / 2) * s);
          const zone = `${cy < H / 3 ? 'top' : cy > (2 * H) / 3 ? 'bottom' : 'middle'}-${cx < W / 3 ? 'left' : cx > (2 * W) / 3 ? 'right' : 'centre'}`;
          report(`px:pop:${b.dir}:${id(e)}`, a, 'warn', share, `${name(e)} ${b.dir === 'in' ? 'pops in' : 'vanishes'} in one frame at ${a.toFixed(2)}s (${Math.round(share * 100)}% of its change, ${zone} around x ${cx} y ${cy}) — give it ${b.dir === 'in' ? 'an entrance (dur ≥ 0.3)' : 'an exit (outDur ≥ 0.3)'} or put it on a camera cut`);
        } finally {
          for (const x of frozenEls) { delete x.update; delete x.dom; }
        }
      }
    } finally {
      delete scene.camera.state;
      if (scene.camera.state !== camState) scene.camera.state = camState;
      scene._bldg = bld;
    }
  }

  for (const f of [...acc.values()].sort((x, y) => (x.key < y.key ? -1 : 1))) for (const t of f.ts) ctx.note(f.key, f.msg, t, f.level);
  log(`deep: ${T.length} sample times, ${((performance.now() - started) / 1000).toFixed(1)}s`);
}
