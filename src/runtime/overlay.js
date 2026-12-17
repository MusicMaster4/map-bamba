// Screen-space and geo-anchored DOM elements: text, labels, pins, movers, counters, legends,
// and the non-verbal devices (spotlight, ping, route bar, scale bar, profile).
import { ease as getEase, prog, clamp, lerp, check } from './ease.js';
import { Timed } from './layers.js';
import { rgba } from './color.js';
import { haversine, bbox as geoBbox } from './geo.js';
import { YuvPacker } from './yuv.js';
import { postSetup, postMap, postFrame } from './post.js';

const h = (tag, cls, parent, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (parent) parent.appendChild(e); return e; };
const stag = (P, i, n, s) => clamp(P * (1 + s * (n - 1)) - s * i);
// local curves: confident, overshoot-free arrivals
const soft = (p) => 1 - (1 - p) ** 4;                         // = outQuart
const expo = (p) => (p >= 1 ? 1 : 1 - 2 ** (-10 * p) * (1 - p)); // outExpo that lands exactly on 1
const smooth = (p) => p * p * (3 - 2 * p);
const px = (v) => v.toFixed(2) + 'px';
const isLine = (x) => !!(x && x.metric && typeof x.progress === 'function');
const isLngLat = (x) => Array.isArray(x) && typeof x[0] === 'number' && typeof x[1] === 'number';

// ---- text entrance presets ----------------------------------------------------------------
// split: how the text is broken up; stagger: delay between parts (fraction of the part duration);
// apply(part, p): style a part at eased progress p (0 hidden → 1 settled).
export const TEXT_IN = {
  none: { split: null, apply: () => {} },
  fade: { split: null, apply: (e, p) => { e.style.opacity = p; } },
  rise: { split: 'line', stagger: 0.25, ease: 'outQuart', apply: (e, p) => { e.style.opacity = Math.min(1, p * 1.7); e.style.transform = p < 1 ? `translateY(${((1 - p) * 0.5).toFixed(4)}em)` : ''; } },
  mask: { split: 'line', stagger: 0.22, mask: true, ease: expo, apply: (e, p) => { e.style.transform = p < 1 ? `translateY(${((1 - p) * 108).toFixed(3)}%)` : ''; } },
  blur: { split: null, ease: 'outCubic', apply: (e, p) => { e.style.opacity = p; e.style.filter = p < 1 ? `blur(${((1 - p) * 0.35).toFixed(3)}em)` : ''; } },
  words: { split: 'word', stagger: 0.3, ease: 'outQuart', apply: (e, p) => { e.style.opacity = Math.min(1, p * 1.5); e.style.transform = p < 1 ? `translateY(${((1 - p) * 0.4).toFixed(4)}em)` : ''; } },
  chars: { split: 'char', stagger: 0.12, ease: 'outCubic', apply: (e, p) => { e.style.opacity = p; e.style.transform = p < 1 ? `translateY(${((1 - p) * 0.25).toFixed(4)}em)` : ''; } },
  type: { split: 'char', stagger: 1, ease: 'linear', apply: (e, p) => { e.style.opacity = p > 0 ? 1 : 0; } },
  track: { split: null, ease: 'outQuart', apply: (e, p) => { e.style.opacity = p; e.style.letterSpacing = `calc(var(--ls, 0em) + ${((1 - p) * 0.22).toFixed(4)}em)`; } },
  wipe: { split: null, ease: 'inOutCubic', apply: (e, p) => { e.style.clipPath = p < 1 ? `inset(-10% ${((1 - p) * 100).toFixed(2)}% -10% 0)` : ''; } },
};
export const TEXT_OUT = {
  fade: (e, p) => { e.style.opacity = 1 - p; },
  blur: (e, p) => { e.style.opacity = 1 - p; e.style.filter = p > 0 ? `blur(${(p * 0.3).toFixed(3)}em)` : ''; },
  drop: (e, p) => { e.style.opacity = 1 - p; e.style.transform = `translateY(${p * 0.5}em)`; },
  wipe: (e, p) => { e.style.clipPath = p > 0 ? `inset(-10% 0 -10% ${(p * 100).toFixed(2)}%)` : ''; },
};
const pick = (table, name, what) => { const v = table[name]; if (!v) throw new Error(`Unknown ${what} preset "${name}". Valid: ${Object.keys(table).join(', ')}`); return v; };

/** Break text into animatable parts. Returns the list of part elements. */
function splitText(root, text, preset) {
  const parts = [];
  for (const line of String(text).split('\n')) {
    const ln = h('span', 'ln' + (preset.mask ? ' ln-mask' : ''), root);
    const li = h('span', 'li', ln);
    if (preset.split === 'line' || !preset.split) { li.textContent = line; if (preset.split) parts.push(li); continue; }
    line.split(/(\s+)/).forEach((tok) => {
      if (!tok) return;
      if (/^\s+$/.test(tok)) { li.appendChild(document.createTextNode(' ')); return; }
      const w = h('span', 'w', li);
      if (preset.split === 'word') { w.textContent = tok; parts.push(w); } else for (const ch of tok) parts.push(h('span', 'ch', w, ch));
    });
  }
  return parts;
}

class Reveal {
  constructor(root, blocks, inName, outName) {
    this.root = root;
    this.in = pick(TEXT_IN, inName, 'text "in"');
    this.out = pick(TEXT_OUT, outName, 'text "out"');
    this.ease = getEase(this.in.ease || 'outCubic');
    this.parts = [];
    for (const [el, text] of blocks) this.parts.push(...splitText(el, text, this.in));
    if (!this.in.split) this.parts = [root];
  }
  apply(pin, pout) {
    const n = this.parts.length, s = this.in.stagger || 0;
    for (let i = 0; i < n; i++) this.in.apply(this.parts[i], this.in.ease === 'linear' ? stag(pin, i, n, s) : this.ease(stag(pin, i, n, s)));
    if (this.in.split) this.root.style.opacity = '';
    if (pout > 0) this.out(this.root, getEase('inCubic')(pout));
    else if (this.in.split) { this.root.style.filter = ''; this.root.style.clipPath = ''; this.root.style.transform = this.baseTransform || ''; }
  }
}

const STYLES = ['title', 'caption', 'note', 'mono', 'serif', 'quote'];

/** Shared behaviour for elements placed on the 3×3 screen grid. */
export class ScreenEl extends Timed {
  constructor(scene, o, defaults, allowed, what) {
    check(o, [...allowed, 'pos', 'offset', 'color', 'width', 'align'], what);
    super(scene, o, defaults);
    this.o = o;
    this.pos = o.pos ?? defaults.pos ?? 'bl';
  }
  place(el) {
    const o = this.o, ov = this.scene.overlay;
    if (Array.isArray(this.pos)) { ov.free.appendChild(el); el.style.position = 'absolute'; el.style.left = this.pos[0] * ov.u + 'px'; el.style.top = this.pos[1] * ov.u + 'px'; }
    else ov.anchor(this.pos).appendChild(el);
    if (o.offset) el.style.margin = `${o.offset[1] * ov.u}px ${-o.offset[0] * ov.u}px ${-o.offset[1] * ov.u}px ${o.offset[0] * ov.u}px`;
    if (o.color) { el.style.color = o.color; el.style.setProperty('--c', o.color); }
    if (o.width && !this.ownWidth) el.style.maxWidth = o.width * ov.u + 'px';
    if (o.align) el.style.textAlign = o.align;
    this.el = el;
  }
  show(t) {
    const on = t >= this.at && (this.end === null || t < this.end + this.outDur);
    this.el.style.display = on ? '' : 'none';
    return on;
  }
  pin(t) { return prog(t, this.at, this.dur); }
  pout(t) { return this.end === null ? 0 : prog(t, this.end, this.outDur); }
  /** eased presence 0..1 for whole-element fades */
  pres(t, fade = 0.6) { return getEase('outCubic')(prog(t, this.at - 0.001, fade)) * (1 - getEase('inOutCubic')(this.pout(t))); }
  /** which side of the frame the element hugs: -1 left, 0 centre, 1 right */
  hAlign() { const p = Array.isArray(this.pos) ? 'tl' : this.pos; return p.endsWith('r') ? 1 : p === 't' || p === 'c' || p === 'b' ? 0 : -1; }
}

/** Screen text. s.text(str, { pos, style, in, out, at, end, dur, size, color, sub }) */
export class TextEl extends ScreenEl {
  constructor(scene, text, o = {}) {
    super(scene, o, { dur: o.in === 'type' ? Math.max(0.6, String(text).length * 0.045) : 0.9, pos: 'bl' }, ['style', 'in', 'out', 'size', 'weight', 'upper', 'tracking', 'font', 'italic', 'sub', 'plate'], 's.text()');
    this.text = text;
    this.style = o.style || 'caption';
    if (!STYLES.includes(this.style)) throw new Error(`Unknown text style "${this.style}". Valid: ${STYLES.join(', ')}`);
  }
  mount() {
    const o = this.o, u = this.scene.overlay.u;
    const el = h('div', `b-text b-${this.style}`);
    if (o.plate !== false) this.plate = h('div', 'b-plate', el);
    const main = h('div', 'b-main', el);
    const blocks = [[main, this.text]];
    if (o.size) main.style.fontSize = o.size * u + 'px';
    if (o.weight) main.style.fontWeight = o.weight;
    if (o.upper) main.style.textTransform = 'uppercase';
    if (o.tracking != null) { main.style.letterSpacing = o.tracking + 'em'; main.style.setProperty('--ls', o.tracking + 'em'); }
    if (o.font) main.style.fontFamily = `var(--f-${o.font})`;
    if (o.italic) main.style.fontStyle = 'italic';
    if (o.sub) blocks.push([h('div', 'b-sub', el), o.sub]);
    this.place(el);
    this.reveal = new Reveal(el, blocks, o.in || (this.style === 'title' ? 'mask' : 'rise'), o.out || 'fade');
  }
  update(t) {
    if (!this.show(t)) return;
    this.reveal.apply(this.pin(t), this.pout(t));
    if (this.plate) this.plate.style.opacity = clamp(this.pin(t) * 2.5) * (this.reveal.in.split ? 1 - this.pout(t) : 1);
  }
}

/**
 * Odometer digits: every digit is a vertical strip 0–9 that rolls into place. The DOM is rebuilt only
 * when the number's shape changes (one more digit), so it stays a pure function of the value.
 */
class Roller {
  constructor(row, fmt, dec) { this.row = row; this.fmt = fmt; this.dec = dec; this.key = null; this.cols = []; }
  /** rest: the value is not changing, so show it rounded and settled (no digit left mid-roll) */
  set(v, rest = false) {
    const sc = 10 ** this.dec, N = rest ? Math.round(Math.abs(v) * sc) : Math.abs(v) * sc, base = Math.floor(N + 1e-9);
    const parts = this.fmt.formatToParts((Math.sign(v) || 1) * base / sc);
    const key = parts.map((p) => (p.type === 'integer' || p.type === 'fraction' ? '#'.repeat(p.value.length) : p.value)).join('');
    if (key !== this.key) {
      this.key = key;
      this.row.textContent = '';
      this.cols = [];
      for (const p of parts) {
        if (p.type !== 'integer' && p.type !== 'fraction') { h('span', 'rd-lit', this.row, p.value); continue; }
        for (let i = 0; i < p.value.length; i++) {
          const col = h('span', 'rd', this.row);
          h('span', 'rd-ghost', col, '0');
          const strip = h('span', 'rd-s', col);
          for (let d = 0; d <= 10; d++) h('span', null, strip, String(d % 10));
          this.cols.push({ col, strip });
        }
      }
    }
    // the lowest digit snaps over the last 35% of each step; a higher digit rolls with it on a carry
    const f0 = N - base, roll = smooth(clamp((f0 - 0.65) / 0.35));
    const n = this.cols.length;
    for (let k = 0; k < n; k++) {
      const p = n - 1 - k, unit = 10 ** p;
      const digit = Math.floor(base / unit) % 10, carry = base % unit === unit - 1 || p === 0;
      const m = digit + (carry ? roll : 0), moving = m - Math.floor(m) > 0.001, c = this.cols[k];
      c.strip.style.transform = m ? `translateY(${(-m * 1.15).toFixed(4)}em)` : '';
      // a rolling column is clipped tight with soft top/bottom; at rest the digit keeps its full halo
      c.col.classList.toggle('moving', moving);
    }
  }
}

/** Animated number. s.counter({ to, from, follow: line, decimals, prefix, unit, label, pos, at, dur, roll }) */
export class CounterEl extends ScreenEl {
  constructor(scene, o = {}) { super(scene, o, { dur: 3, pos: 'br', ease: 'inOutSine' }, ['to', 'from', 'follow', 'value', 'decimals', 'prefix', 'unit', 'label', 'format', 'size', 'fade', 'roll'], 's.counter()'); }
  mount() {
    const o = this.o, u = this.scene.overlay.u;
    const el = h('div', 'b-counter');
    const row = (this.row = h('div', 'b-num', el));
    if (o.prefix) h('span', 'b-unit b-pre', row, o.prefix);
    this.num = h('span', 'b-digits', row);
    if (o.unit) h('span', 'b-unit', row, o.unit);
    if (o.label) this.lbl = h('div', 'b-lbl', el, o.label);
    if (o.size) row.style.fontSize = o.size * u + 'px';
    const nf = new Intl.NumberFormat(this.scene.cfg.locale, { minimumFractionDigits: o.decimals ?? 0, maximumFractionDigits: o.decimals ?? 0 });
    this.fmt = o.format || ((v) => nf.format(v));
    if (o.roll && !o.format) { this.roller = new Roller(this.num, nf, o.decimals ?? 0); row.classList.add('roll'); }
    this.place(el);
    this.fadeIn = o.fade ?? 0.6;
  }
  value(t) {
    const o = this.o;
    if (typeof o.value === 'function') return o.value(t);
    if (o.follow) return (o.from ?? 0) + ((o.to ?? o.follow.km) - (o.from ?? 0)) * o.follow.progress(t);
    return lerp(o.from ?? 0, o.to ?? 0, this.easeIn(prog(t, this.at, this.dur)));
  }
  update(t) {
    if (!this.show(t)) return;
    const v = this.value(t);
    if (this.roller && typeof v === 'number') { if (this.num.firstChild?.nodeType === 3) this.roller.key = null; this.roller.set(v, this.value(t - 1 / 60) === v); } // compared with a moment earlier: still a pure function of t
    else this.num.textContent = typeof v === 'string' ? v : this.fmt(v);
    // the figure lifts into place; unit and label settle a beat later
    const k = Math.max(0.35, this.fadeIn), p = soft(prog(t, this.at, k * 1.2)), q = soft(prog(t, this.at + k * 0.3, k * 1.2));
    this.row.style.transform = p < 1 ? `translateY(${((1 - p) * 0.16).toFixed(4)}em)` : '';
    if (this.lbl) { this.lbl.style.opacity = q; this.lbl.style.transform = q < 1 ? `translateY(${((1 - q) * 0.5).toFixed(4)}em)` : ''; }
    this.el.style.opacity = getEase('outCubic')(prog(t, this.at, this.fadeIn)) * (1 - getEase('inOutCubic')(this.pout(t)));
  }
}

/** Colour key. s.legend([{ color, label, kind: 'fill'|'line'|'dot'|'hatch' }], { pos, at }) */
export class LegendEl extends ScreenEl {
  constructor(scene, items, o = {}) { super(scene, o, { dur: 0.8, pos: 'bl' }, [], 's.legend()'); if (!Array.isArray(items)) throw new Error('s.legend(items, options): items must be an array of { color, label, kind }'); this.items = items; }
  mount() {
    const el = h('div', 'b-legend');
    this.rows = this.items.map((it) => {
      const r = h('div', 'b-leg-row', el);
      const sw = h('span', 'b-sw b-sw-' + (it.kind || 'fill'), r);
      sw.style.setProperty('--c', it.color);
      h('span', 'b-leg-txt', r, it.label);
      return r;
    });
    this.place(el);
  }
  update(t) {
    if (!this.show(t)) return;
    const P = this.pin(t), n = this.rows.length;
    this.rows.forEach((r, i) => { const p = soft(stag(P, i, n, 0.3)); r.style.opacity = p; r.style.transform = p < 1 ? `translateY(${((1 - p) * 0.45).toFixed(4)}em)` : ''; });
    this.el.style.opacity = 1 - getEase('inOutCubic')(this.pout(t));
  }
}

/** Thin time axis with a moving playhead. s.timebar({ from, to, at, dur, marks: [{ at: date|number, label }], format }) */
export class TimebarEl extends ScreenEl {
  constructor(scene, o = {}) { super(scene, o, { dur: 10, pos: 'b', ease: 'linear' }, ['from', 'to', 'marks'], 's.timebar()'); this.ownWidth = true; }
  mount() {
    const o = this.o, u = this.scene.overlay.u;
    const num = (v) => (typeof v === 'number' ? v : +new Date(v));
    this.a = num(o.from); this.b = num(o.to);
    const el = h('div', 'b-timebar');
    h('div', 'b-plate', el).style.opacity = 0.9;
    el.style.width = (o.width ?? 900) * u + 'px';
    const track = (this.track = h('div', 'b-tb-track', el));
    this.fill = h('div', 'b-tb-fill', track);
    this.ticks = (o.marks || []).map((m) => {
      const x = (num(m.at) - this.a) / (this.b - this.a);
      const tick = h('div', 'b-tb-tick', track);
      tick.style.left = x * 100 + '%';
      const lbl = m.label ? h('span', 'b-tb-lbl', tick, m.label) : null;
      return { x, tick, lbl };
    });
    this.head = h('div', 'b-tb-head', track);
    this.place(el);
    el.style.maxWidth = 'none';
  }
  update(t) {
    if (!this.show(t)) return;
    const p = this.easeIn(prog(t, this.at, this.dur));
    const r = soft(prog(t, this.at, 0.9));
    this.track.style.clipPath = r < 1 ? `inset(-${px(40 * this.scene.overlay.u)} ${((1 - r) * 100).toFixed(2)}% -${px(40 * this.scene.overlay.u)} 0)` : '';
    this.fill.style.width = (p * 100).toFixed(3) + '%';
    this.head.style.left = (p * 100).toFixed(3) + '%';
    for (const k of this.ticks) { const lit = clamp((p - k.x) / 0.01 + 1); k.tick.style.setProperty('--lit', lit.toFixed(3)); }
    this.el.style.opacity = this.pres(t);
  }
}

/**
 * Journey strip: a hairline that fills in step with a line's drawing, with a tick per stop that lights
 * up as the head passes. s.routebar(line, { stops: [{ at: [lng, lat] | 0..1, label, sub }], km, pos, width })
 */
export class RoutebarEl extends ScreenEl {
  constructor(scene, line, o = {}) {
    super(scene, o, { dur: 1, pos: 'b' }, ['stops', 'km'], 's.routebar()');
    if (!isLine(line)) throw new Error('s.routebar(line, options): first argument must be a line created with s.line()');
    this.line = line;
    this.ownWidth = true;
    if (o.at === undefined && line.drawSpan?.()) this.at = Math.max(0, line.drawSpan().at - 0.6);
    this.stops = (o.stops || []).map((s, i) => {
      if (!s || (s.at === undefined && !isLngLat(s))) throw new Error(`s.routebar(): stops[${i}] must be { at: [lng, lat] | 0..1, label, sub }`);
      const at = isLngLat(s) ? s : s.at;
      const f = typeof at === 'number' ? clamp(at) : line.metric.fractionOf(at);
      return { f, label: s.label ?? null, sub: s.sub ?? null };
    }).sort((a, b) => a.f - b.f);
  }
  mount() {
    const o = this.o, u = this.scene.overlay.u, km = this.line.km;
    const el = h('div', 'b-route');
    el.style.width = (o.width ?? 900) * u + 'px';
    const track = (this.track = h('div', 'b-rt-track', el));
    this.fill = h('div', 'b-rt-fill', track);
    const nf = new Intl.NumberFormat(this.scene.cfg.locale, { maximumFractionDigits: km < 20 ? 1 : 0 });
    this.items = this.stops.map((s) => {
      const st = h('div', 'b-rt-stop', track);
      st.style.left = s.f * 100 + '%';
      const tick = h('i', 'b-rt-tick', st);
      let lbl = null;
      const sub = s.sub ?? (o.km ? `${nf.format(s.f * km)} km` : null);
      if (s.label || sub) {
        lbl = h('div', 'b-rt-lbl' + (s.f < 0.02 ? ' first' : s.f > 0.98 ? ' last' : ''), st);
        if (s.label) h('div', 'b-rt-name', lbl, s.label);
        if (sub) h('div', 'b-rt-sub', lbl, sub);
      }
      return { ...s, st, tick, lbl };
    });
    this.head = h('div', 'b-rt-head', track);
    this.place(el);
    el.style.maxWidth = 'none';
  }
  /** Labels that would touch their neighbour go above the line instead (needs fonts, so done on first use). */
  _stagger() {
    this._laid = true;
    const W = this.el.offsetWidth, gap = 14 * this.scene.overlay.u, last = [-Infinity, -Infinity];
    for (const it of this.items) {
      if (!it.lbl) continue;
      const w = it.lbl.offsetWidth, x = it.f * W;
      const a = it.lbl.classList.contains('first') ? x : it.lbl.classList.contains('last') ? x - w : x - w / 2;
      const row = a >= last[0] + gap ? 0 : a >= last[1] + gap ? 1 : 0;
      last[row] = a + w;
      if (row) { it.lbl.classList.add('up'); this.el.classList.add('has-up'); }
    }
  }
  update(t) {
    if (!this.show(t)) return;
    if (!this._laid) this._stagger();
    const u = this.scene.overlay.u, p = this.line.progress(t);
    const r = soft(prog(t, this.at, this.dur));
    this.track.style.clipPath = r < 1 ? `inset(-${px(60 * u)} ${((1 - r) * 100).toFixed(2)}% -${px(80 * u)} -${px(20 * u)})` : '';
    this.fill.style.width = (p * 100).toFixed(3) + '%';
    this.head.style.left = (p * 100).toFixed(3) + '%';
    this.head.style.opacity = clamp(p / 0.004).toFixed(3);
    for (const it of this.items) {
      const lit = smooth(clamp((p - it.f) / 0.012 + 1));
      const show = soft(clamp((r - it.f) / 0.25 + 0.4));
      it.st.style.setProperty('--lit', lit.toFixed(3));
      it.st.style.opacity = show.toFixed(3);
      if (it.lbl) it.lbl.style.transform = show < 1 ? `translateY(${((1 - show) * 0.4).toFixed(4)}em)` : '';
    }
    this.el.style.opacity = this.pres(t);
  }
}

const NICE = [1, 2, 5];
/**
 * Map scale that stays true as the camera moves: s.scalebar({ pos: 'bl', units: 'metric'|'imperial', max: 150, north: true })
 */
export class ScalebarEl extends ScreenEl {
  constructor(scene, o = {}) {
    super(scene, o, { dur: 0.8, pos: 'bl' }, ['units', 'max', 'north'], 's.scalebar()');
    if (o.units && !['metric', 'imperial'].includes(o.units)) throw new Error(`Unknown scalebar units "${o.units}". Valid: metric, imperial`);
    this.text = undefined;
  }
  mount() {
    const o = this.o;
    const el = h('div', 'b-scale');
    if (o.north) {
      this.north = h('div', 'b-north', el);
      this.north.innerHTML = '<svg viewBox="0 0 20 32"><path d="M10 1 15 20 10 17 5 20z" class="n1"/><path d="M10 31 15 12 10 15 5 12z" class="n2"/></svg>';
      this.needle = this.north.firstChild;
      h('span', 'b-north-n', this.north, 'N');
    }
    const box = h('div', 'b-sc-box', el);
    this.lbl = h('div', 'b-sc-lbl', box);
    this.bar = h('div', 'b-sc-bar', box);
    h('i', 'b-sc-mid', this.bar);
    this.place(el);
    this.nf = new Intl.NumberFormat(this.scene.cfg.locale, { maximumFractionDigits: 1 });
  }
  update(t) {
    if (!this.show(t)) return;
    const s = this.scene, map = s.map, u = s.overlay.u, W = s.width, H = s.height;
    const a = map.unproject([W / 2 - 50, H / 2]), b = map.unproject([W / 2 + 50, H / 2]);
    const mpp = (haversine([a.lng, a.lat], [b.lng, b.lat]) * 1000) / 100;
    const imp = this.o.units === 'imperial';
    const maxPx = (this.o.max ?? 150) * u;
    // the longest round length that fits: 1-2-5 steps in m/km, or ft below half a mile and mi above
    let best = null;
    for (let e = -1; e < 8; e++) for (const n of NICE) {
      const v = n * 10 ** e;
      const cands = imp ? [[v * 0.3048, `${this.nf.format(v)} ft`, v <= 2000], [v * 1609.344, `${this.nf.format(v)} mi`, v >= 0.5]] : [[v, v >= 1000 ? `${this.nf.format(v / 1000)} km` : `${this.nf.format(v)} m`, true]];
      for (const [m, txt, ok] of cands) if (ok && m / mpp <= maxPx && (!best || m > best.m)) best = { m, txt };
    }
    if (!best || !isFinite(mpp)) { this.el.style.opacity = 0; return; }
    const txt = best.txt;
    if (this.lbl.textContent !== txt) this.lbl.textContent = txt;
    const r = soft(prog(t, this.at, this.dur));
    this.bar.style.width = px((best.m / mpp) * r);
    if (this.needle) this.needle.style.transform = `rotate(${(-map.getBearing()).toFixed(3)}deg)`;
    this.el.style.opacity = this.pres(t);
  }
}

/**
 * Elevation / value sparkline that fills in step with a line: s.profile(line, values, { unit, label, pos, width, height })
 * values: numbers spaced evenly along the line, or [km, value] pairs.
 */
export class ProfileEl extends ScreenEl {
  constructor(scene, line, values, o = {}) {
    super(scene, o, { dur: 1, pos: 'br' }, ['height', 'unit', 'label', 'decimals', 'fill', 'min', 'max', 'readout'], 's.profile()');
    if (!isLine(line)) throw new Error('s.profile(line, values, options): first argument must be a line created with s.line()');
    if (!Array.isArray(values) || values.length < 2) throw new Error('s.profile(line, values): values must be an array of 2+ numbers (evenly spaced along the line) or [km, value] pairs');
    this.line = line;
    this.ownWidth = true;
    this.text = undefined;
    if (o.at === undefined && line.drawSpan?.()) this.at = Math.max(0, line.drawSpan().at - 0.6);
    const pairs = typeof values[0] === 'number' ? values.map((v, i) => [i / (values.length - 1), v]) : values.map(([k, v]) => [k / line.km, v]);
    if (pairs.some(([f, v]) => !isFinite(f) || !isFinite(v))) throw new Error('s.profile(): values contain non-numbers');
    this.pts = pairs.sort((a, b) => a[0] - b[0]);
  }
  valueAt(f) {
    const p = this.pts;
    if (f <= p[0][0]) return p[0][1];
    for (let i = 1; i < p.length; i++) if (f <= p[i][0]) return lerp(p[i - 1][1], p[i][1], (f - p[i - 1][0]) / (p[i][0] - p[i - 1][0] || 1));
    return p[p.length - 1][1];
  }
  mount() {
    const o = this.o, u = this.scene.overlay.u;
    const W = (this.W = (o.width ?? 440) * u), H = (this.H = (o.height ?? 72) * u);
    const vs = this.pts.map((p) => p[1]);
    let lo = o.min ?? Math.min(...vs), hi = o.max ?? Math.max(...vs);
    if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
    const pad = 3 * u;
    this.y = (v) => H - pad - ((v - lo) / (hi - lo)) * (H - 2 * pad);
    const d = this.pts.map(([f, v], i) => `${i ? 'L' : 'M'}${(f * W).toFixed(2)} ${this.y(v).toFixed(2)}`).join('');
    const id = this.scene.uid('pf');
    const el = h('div', 'b-profile');
    el.style.width = W + 'px';
    const plot = (this.plot = h('div', 'b-pf-plot', el));
    plot.style.height = H + 'px';
    plot.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" overflow="visible">
      <defs><clipPath id="${id}"><rect x="-4" y="-40" width="0" height="${H + 80}"/></clipPath>
      <linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity="${o.fill ?? 0.22}"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
      <path class="pf-ghost" d="${d}"/>
      <g clip-path="url(#${id})"><path class="pf-area" d="${d}L${W} ${H}L0 ${H}Z" fill="url(#${id}g)"/><path class="pf-line" d="${d}"/></g>
      <line class="pf-base" x1="0" x2="${W}" y1="${H}" y2="${H}"/></svg>`;
    this.clip = plot.querySelector('rect');
    this.dot = h('i', 'b-pf-dot', plot);
    this.read = o.readout === false ? null : h('div', 'b-pf-read', plot);
    if (o.label) this.lbl = h('div', 'b-pf-lbl', el, o.label);
    this.nf = new Intl.NumberFormat(this.scene.cfg.locale, { maximumFractionDigits: o.decimals ?? 0, minimumFractionDigits: o.decimals ?? 0 });
    this.place(el);
    el.style.maxWidth = 'none';
  }
  update(t) {
    if (!this.show(t)) return;
    const p = this.line.progress(t), x = p * this.W, v = this.valueAt(p), y = this.y(v);
    const r = soft(prog(t, this.at, this.dur));
    this.plot.style.clipPath = r < 1 ? `inset(-40% ${((1 - r) * 100).toFixed(2)}% -40% -5%)` : '';
    this.clip.setAttribute('width', (x + 4).toFixed(2));
    const on = p > 0.0005 ? 1 : 0;
    this.dot.style.transform = `translate(${px(x)}, ${px(y)}) translate(-50%, -50%)`;
    this.dot.style.opacity = on;
    if (this.read) {
      const txt = `${this.nf.format(v)}${this.o.unit ? ' ' + this.o.unit : ''}`;
      if (this.read.textContent !== txt) this.read.textContent = txt;
      // the readout rides above the head, kept inside the plot's width
      const half = this.read.offsetWidth / 2, rx = clamp(x, half, this.W - half);
      this.read.style.transform = `translate(${px(rx - half)}, ${px(y - 14 * this.scene.overlay.u)}) translateY(-100%)`;
      this.read.style.opacity = on;
    }
    this.el.style.opacity = this.pres(t);
  }
}

// ---- geo-anchored ---------------------------------------------------------------------------
const SIDES = { right: [1, 0], left: [-1, 0], top: [0, -1], bottom: [0, 1], center: [0, 0] };
const LABEL_STYLES = ['city', 'place', 'water', 'note', 'tag'];
const PIN_KINDS = ['dot', 'ring', 'pulse', 'stem', 'num', 'none'];

/**
 * A point on the map with an optional label: s.pin(lnglat, text, o) / s.label(lnglat, text, o)
 * o = { kind: dot|ring|pulse|stem|num|none, side: right|left|top|bottom|center, style: city|place|water|note|tag,
 *       sub, color, size, n, offset: [dx, dy] (label displacement in px, draws a leader line), stem: px, at, end }
 */
export class PinEl extends Timed {
  constructor(scene, lnglat, text, o = {}) {
    check(o, ['kind', 'side', 'style', 'size', 'color', 'sub', 'offset', 'leader', 'stem', 'alt', 'altGrow', 'labelColor', 'textSize', 'n'], 's.pin() / s.label()');
    super(scene, o, { dur: 0.9 });
    if (!lnglat || typeof lnglat[0] !== 'number') throw new Error('pin/label: first argument must be [lng, lat]');
    this.lnglat = [lnglat[0], lnglat[1]];
    this.text = text;
    this.autoSide = o.side === undefined && !o.offset && o.kind !== 'stem' && !!text; // no side given: pick the clearest one
    this.o = { kind: 'dot', side: 'right', style: 'city', size: o.kind === 'num' ? 26 : 12, color: scene.theme.accent, ...o };
    if (!PIN_KINDS.includes(this.o.kind)) throw new Error(`Unknown pin kind "${this.o.kind}". Valid: ${PIN_KINDS.join(', ')}`);
    if (!LABEL_STYLES.includes(this.o.style)) throw new Error(`Unknown label style "${this.o.style}". Valid: ${LABEL_STYLES.join(', ')}`);
    if (!SIDES[this.o.side]) throw new Error(`Unknown side "${this.o.side}". Valid: ${Object.keys(SIDES).join(', ')}`);
    if (this.o.kind === 'num' && this.o.n == null) this.o.n = scene._numPin = (scene._numPin || 0) + 1; // numbered in creation order
  }
  mount() {
    const o = this.o, ov = this.scene.overlay, u = ov.u;
    const el = (this.el = h('div', 'g-pin', ov.geo));
    el.style.setProperty('--c', o.color);
    const size = o.size * u;
    let anchor = [0, 0]; // where the label attaches, relative to the point
    if (o.kind === 'stem') {
      const len = (o.stem ?? 70) * u;
      this.foot = h('div', 'g-foot', el);
      this.stem = h('div', 'g-stem', el);
      this.stem.style.height = len + 'px';
      anchor = [0, -len];
    }
    if (o.kind !== 'none') {
      if (o.kind === 'pulse') this.rings = [0, 1, 2].map(() => h('div', 'g-ring-fx', el));
      else this.ripple = h('div', 'g-ring-fx', el);
      this._fx = size;
      const cls = o.kind === 'ring' ? 'ring' : o.kind === 'num' ? 'num' : 'solid';
      this.dot = h('div', 'g-dot g-dot-' + cls, el);
      this.dot.style.width = this.dot.style.height = size + 'px';
      if (o.kind === 'num') { this.dot.textContent = String(o.n); this.dot.style.fontSize = size * 0.5 + 'px'; }
    }
    if (this.text) {
      let side = o.side;
      let dx, dy;
      if (o.offset) {
        [dx, dy] = [o.offset[0] * u, o.offset[1] * u];
        const len = Math.hypot(dx, dy);
        if (len > 20 * u && o.leader !== false) {
          // from just outside the dot to just short of the label, with a small knot at the label end
          const g0 = o.kind === 'none' ? 0 : size / 2 + 4 * u, g1 = 7 * u, ang = Math.atan2(dy, dx);
          this.leader = h('div', 'g-leader', el);
          this.leader.style.left = Math.cos(ang) * g0 + 'px';
          this.leader.style.top = Math.sin(ang) * g0 + 'px';
          this.leader.style.width = Math.max(0, len - g0 - g1) + 'px';
          this.leader.style.transform = `rotate(${ang}rad)`;
          this.knot = h('div', 'g-knot', el);
          this.knot.style.left = dx - Math.cos(ang) * g1 + 'px';
          this.knot.style.top = dy - Math.sin(ang) * g1 + 'px';
        }
        if (!o.side || o.side === 'right') side = Math.abs(dx) >= Math.abs(dy) * 0.6 ? (dx >= 0 ? 'right' : 'left') : dy < 0 ? 'top' : 'bottom';
      } else {
        const gap = (o.kind === 'none' ? 0 : size / 2 + 9 * u) + (o.kind === 'stem' ? 2 * u : 0);
        const sd = o.kind === 'stem' && o.side === 'right' ? 'top' : o.side;
        side = sd;
        [dx, dy] = [anchor[0] + SIDES[sd][0] * gap, anchor[1] + SIDES[sd][1] * gap];
      }
      const lab = (this.lab = h('div', `g-label g-${o.style} g-side-${side}`, el));
      lab.style.left = dx + 'px';
      lab.style.top = dy + 'px';
      this._gap = o.kind === 'none' ? 0 : size / 2 + 9 * u;
      const inner = (this.inner = h('div', 'g-label-in', lab));
      this.nameEl = h('div', 'g-name', inner, this.text);
      if (o.sub) this.subEl = h('div', 'g-sub', inner, o.sub);
      if (o.labelColor) inner.style.color = o.labelColor;
      if (o.textSize) inner.style.fontSize = o.textSize * u + 'px';
      this.side = SIDES[side];
    }
  }
  /** Move the label to another side of the point (used by the automatic layout). */
  setSide(side) {
    this.lab.className = `g-label g-${this.o.style} g-side-${side}`;
    this.lab.style.left = SIDES[side][0] * this._gap + 'px';
    this.lab.style.top = SIDES[side][1] * this._gap + 'px';
    this.side = SIDES[side];
    this.sideName = side;
  }
  /** Label box [x0, y0, x1, y1] relative to the point, for a given side. */
  box(side, w, hh) {
    const [sx, sy] = SIDES[side], g = this._gap;
    const x = sx > 0 ? g : sx < 0 ? -g - w : -w / 2, y = sy > 0 ? g : sy < 0 ? -g - hh : -hh / 2;
    return [x, y, x + w, y + hh];
  }
  /** Label line entrance: slides away from the point while a soft-edged wipe uncovers it. */
  _reveal(e, p) {
    if (!e) return;
    const [sx, sy] = this.side;
    e.style.opacity = Math.min(1, p * 1.6).toFixed(4);
    if (p >= 1) { e.style.transform = ''; e.style.clipPath = ''; return; }
    if (sx !== 0) {
      const c = ((1 - p) * 100).toFixed(2) + '%', pad = '-0.4em';
      e.style.clipPath = sx > 0 ? `inset(${pad} calc(${c} - 0.2em) ${pad} ${pad})` : `inset(${pad} ${pad} ${pad} calc(${c} - 0.2em))`;
      e.style.transform = `translateX(${(-sx * (1 - p) * 0.3).toFixed(4)}em)`;
    } else e.style.transform = `translateY(${((sy === 0 ? 0.25 : -sy * 0.35) * (1 - p)).toFixed(4)}em)`;
  }
  update(t) {
    const on = t >= this.at && (this.end === null || t < this.end + this.outDur);
    const pt = on ? this.scene.project(this.lnglat, (this.o.alt || 0) * (this.o.altGrow ? getEase('outCubic')(prog(t, this.at, this.dur)) : 1)) : null;
    if (!on || !pt.visible) { this.el.style.display = 'none'; return; }
    this.el.style.display = '';
    this.el.style.transform = `translate(${pt.x.toFixed(2)}px, ${pt.y.toFixed(2)}px)`;
    const P = prog(t, this.at, this.dur), u = this.scene.overlay.u;
    const out = this.end === null ? 0 : getEase('inOutCubic')(prog(t, this.end, this.outDur));
    this.el.style.opacity = ((1 - out) * pt.fade).toFixed(4);
    if (this.dot) { const q = expo(clamp(P / 0.5)); this.dot.style.transform = q < 1 ? `translate(-50%, -50%) scale(${(0.15 + 0.85 * q).toFixed(4)})` : 'translate(-50%, -50%)'; this.dot.style.opacity = clamp(P / 0.12); }
    const ring = (r, q, a) => {
      const d = this._fx * (1 + q * 3.2);
      r.style.width = r.style.height = px(d);
      r.style.borderWidth = px(u * (1.8 - q * 1.1));
      r.style.opacity = q >= 1 || q <= 0 ? 0 : ((1 - q) ** 1.6 * a).toFixed(4);
    };
    if (this.ripple) ring(this.ripple, getEase('outCubic')(clamp((t - this.at) / 1.3)), 0.7);
    if (this.rings) this.rings.forEach((r, i) => ring(r, (((t - this.at) / 2.4 + i / 3) % 1 + 1) % 1, 0.75 * clamp(P * 2)));
    if (this.stem) {
      const q = soft(clamp(P / 0.6));
      this.stem.style.transform = q < 1 ? `translateX(-50%) scaleY(${q.toFixed(4)})` : 'translateX(-50%)';
      this.foot.style.opacity = q.toFixed(4);
    }
    if (this.leader) { const p = soft(clamp((P - 0.08) / 0.55)); this.leader.style.clipPath = p < 1 ? `inset(-2px ${((1 - p) * 100).toFixed(2)}% -2px 0)` : ''; this.knot.style.opacity = clamp((P - 0.5) / 0.15); }
    if (this.lab) {
      this.inner.style.opacity = '';
      this.inner.style.transform = '';
      this._reveal(this.nameEl, soft(clamp((P - 0.2) / 0.62)));
      this._reveal(this.subEl, soft(clamp((P - 0.36) / 0.64)));
    }
  }
}

/**
 * Sonar rings at a place — "something happened here", without a word: s.ping(lnglat, { at, count, every, size, color })
 * count: Infinity repeats until `end`.
 */
export class PingEl extends Timed {
  constructor(scene, lnglat, o = {}) {
    check(o, ['count', 'every', 'size', 'color', 'width', 'dot', 'alt'], 's.ping()');
    if (!isLngLat(lnglat)) throw new Error('s.ping(lnglat, options): first argument must be [lng, lat]');
    super(scene, o, { dur: 1.8 });
    this.lnglat = [lnglat[0], lnglat[1]];
    this.o = { count: 3, every: 0.55, size: 150, color: scene.theme.accent, width: 2, dot: true, ...o };
    if (!(this.o.count >= 1)) throw new Error('s.ping(): count must be ≥ 1 (Infinity = until `end`)');
    if (this.o.count === Infinity && o.end === undefined) throw new Error('s.ping(): count: Infinity needs an `end` time');
    this.last = Math.min(this.o.count - 1, Math.floor(((o.end ?? Infinity) - this.at) / this.o.every));
    if (o.end === undefined) { this.end = this.at + this.last * this.o.every + this.dur - 0.4; this.outDur = 0.4; }
  }
  mount() {
    const o = this.o, u = this.scene.overlay.u;
    const el = (this.el = h('div', 'g-ping', this.scene.overlay.geo));
    el.style.setProperty('--c', o.color);
    this.rings = Array.from({ length: Math.min(4, Math.ceil(this.dur / o.every) + 1) }, () => h('div', 'g-ping-r', el));
    if (o.dot) { this.dot = h('div', 'g-ping-d', el); this.dot.style.width = this.dot.style.height = px(Math.max(8, o.size * 0.07) * u); }
  }
  update(t) {
    const o = this.o, u = this.scene.overlay.u;
    const on = t >= this.at && t < this.end + this.outDur;
    const pt = on ? this.scene.project(this.lnglat, o.alt || 0) : null;
    if (!on || !pt.visible) { this.el.style.display = 'none'; return; }
    this.el.style.display = '';
    this.el.style.transform = `translate(${pt.x.toFixed(2)}px, ${pt.y.toFixed(2)}px)`;
    this.el.style.opacity = ((1 - getEase('inOutCubic')(prog(t, this.end, this.outDur))) * pt.fade).toFixed(4);
    // ring k is always the k-th most recent emission, so a fixed pool of elements is enough
    const n = this.rings.length, newest = Math.min(this.last, Math.floor((t - this.at) / o.every));
    for (let k = 0; k < n; k++) {
      const i = newest - k, r = this.rings[k], q = i < 0 ? 1 : (t - this.at - i * o.every) / this.dur;
      if (q >= 1 || q < 0) { r.style.opacity = 0; continue; }
      const e = 1 - (1 - q) ** 3; // fast out, long decay — the sonar feel
      r.style.width = r.style.height = px(o.size * u * (0.06 + 0.94 * e));
      r.style.borderWidth = px(o.width * u * (1.25 - 0.85 * e));
      r.style.opacity = ((1 - q) ** 1.4 * (i === 0 ? 1 : 0.8)).toFixed(4);
    }
    if (this.dot) {
      const a = expo(clamp((t - this.at) / 0.35)), flash = Math.exp(-(t - this.at) * 5);
      this.dot.style.transform = `translate(-50%, -50%) scale(${(a * (1 + flash * 0.6)).toFixed(4)})`;
    }
  }
}

/**
 * Dims the frame except a soft circle that tracks a place, an area or the head of a drawing line.
 * s.spotlight(target, { at, dur, end, radius, dim, feather, color })
 */
export class SpotlightEl extends Timed {
  constructor(scene, target, o = {}) {
    check(o, ['radius', 'dim', 'feather', 'color', 'pad'], 's.spotlight()');
    super(scene, o, { dur: 1.2, ease: 'inOutCubic' });
    if (o.outDur === undefined) this.outDur = 1;
    // dark themes sink into black; light themes get a soft graphite veil (fading to paper would be invisible)
    this.o = { dim: scene.theme.dark ? 0.62 : 0.26, feather: 0.6, pad: 1.15, color: scene.theme.dark ? '#000000' : scene.theme.fg, ...o };
    if (isLine(target)) this.line = target;
    else if (isLngLat(target)) this.lnglat = [target[0], target[1]];
    else {
      try { this.bb = geoBbox(target); } catch { throw new Error('s.spotlight(target): target must be [lng, lat], a line from s.line(), or a geometry (Feature, place, coordinates)'); }
      this.center = [(this.bb[0] + this.bb[2]) / 2, (this.bb[1] + this.bb[3]) / 2];
    }
  }
  mount() { this.el = h('div', 'g-spot', this.scene.overlay.scrim); }
  update(t) {
    const v = this.vis(t);
    if (v <= 0.001) { this.el.style.display = 'none'; return; }
    const s = this.scene, u = s.overlay.u, o = this.o;
    let c, r;
    if (this.line) c = s.project(this.line.headAt(t));
    else if (this.lnglat) c = s.project(this.lnglat);
    else {
      c = s.project(this.center);
      const [w, so, e, n] = this.bb;
      r = Math.max(...[[w, so], [e, so], [e, n], [w, n], [w, (so + n) / 2], [e, (so + n) / 2]].map((q) => { const p = s.project(q); return Math.hypot(p.x - c.x, p.y - c.y); })) * o.pad;
    }
    r = o.radius != null ? o.radius * u : r ?? 190 * u;
    // the iris closes in as it fades up, and opens again on the way out
    const R = r * (1 + (1 - v) * 0.9), F = Math.max(8 * u, R * o.feather), a = o.dim * v;
    const stops = [];
    for (let k = 0; k <= 6; k++) { const q = k / 6; stops.push(`${rgba(o.color, +(a * smooth(q)).toFixed(4))} ${(R + F * (q - 0.35)).toFixed(1)}px`); }
    this.el.style.display = '';
    this.el.style.background = `radial-gradient(circle at ${c.x.toFixed(1)}px ${c.y.toFixed(1)}px, ${stops.join(', ')})`;
  }
}

// helpers shared with the feature modules (sketch.js, inset.js, post.js…)
export { h, stag, soft, expo, smooth, px, isLine, isLngLat };

export const ICONS = {
  plane: '<path d="M24 2.4c1.5 0 2.3 2 2.3 5v11.2l18.8 11v2.9l-18.8-5.3v10.5l5.9 4.3v2.4L24 42.6l-8.2 1.8V42l5.9-4.3V27.2L2.9 32.5v-2.9l18.8-11V7.4c0-3 .8-5 2.3-5z"/><path d="M31.6 22.6a1.2 1.2 0 012.4 0v4.6h-2.4zM14 22.6a1.2 1.2 0 012.4 0v4.6H14z"/>',
  arrow: '<path d="M24 4.5l14 36L24 33.4 10 40.5z"/>',
  ship: '<path d="M24 3c6.5 8.6 9 16.4 9 26v13.5H15V29c0-9.6 2.5-17.4 9-26z"/><path d="M19 27h10v10H19z" opacity=".35" fill="#000"/>',
  car: '<path d="M17 6h14a6 6 0 016 6v24a6 6 0 01-6 6H17a6 6 0 01-6-6V12a6 6 0 016-6z"/><path d="M15.5 15.5c5.4-2 11.6-2 17 0l-1.2 6.5H16.7zM16.8 32h14.4l1 5c-5.3 1.6-11.1 1.6-16.4 0z" opacity=".4" fill="#000"/>',
  dot: '<circle cx="24" cy="24" r="11"/>',
};

/**
 * An icon travelling along a line: s.mover(line, { icon, size, color, at, dur, ease, rotate, halo, shadow })
 * With no at/dur it rides the head of the line as the line draws.
 */
export class MoverEl extends Timed {
  constructor(scene, line, o = {}) {
    check(o, ['icon', 'size', 'color', 'rotate', 'halo', 'shadow'], 's.mover()');
    if (!line || !line.metric) throw new Error('s.mover(line, options): first argument must be a line created with s.line()');
    const span = line.drawSpan?.();
    super(scene, { ...o, at: o.at ?? span?.at }, { dur: span?.dur ?? 5 });
    this.line = line;
    this.own = o.at !== undefined || !line.hasDraw;
    this.o = { icon: 'arrow', size: 40, color: scene.theme.fg, rotate: true, ...o };
    this.move = getEase(o.ease || 'inOutSine');
    if (!ICONS[this.o.icon] && !String(this.o.icon).includes('<')) throw new Error(`Unknown icon "${this.o.icon}". Valid: ${Object.keys(ICONS).join(', ')} or an SVG string (48×48 viewBox, pointing up)`);
  }
  frac(t) { return this.own ? this.move(prog(t, this.at, this.dur)) : this.line.progress(t); }
  mount() {
    const o = this.o, u = this.scene.overlay.u, th = this.scene.theme;
    const el = (this.el = h('div', 'g-mover', this.scene.overlay.geo));
    const s = o.size * u, body = ICONS[o.icon] || o.icon;
    const svg = (inner) => `<svg viewBox="0 0 48 48" width="${s}" height="${s}">${inner}</svg>`;
    // shadow: same silhouette, softened, cast down-right (further for the plane, which flies)
    if (o.shadow ?? true) {
      const lift = o.icon === 'plane' ? 0.2 : 0.06;
      this.shOff = [s * lift * 0.55, s * lift];
      this.sh = h('div', 'g-mv-sh', el);
      this.sh.innerHTML = svg(`<g fill="#000">${body}</g>`);
      this.sh.firstChild.style.filter = `blur(${(s * (o.icon === 'plane' ? 0.06 : 0.045)).toFixed(2)}px)`;
      this.sh.style.opacity = th.dark ? 0.7 : 0.32;
    }
    // a thin halo drawn as a stroke under the fill: crisper and cheaper than a filter
    const halo = o.halo === false ? '' : `<g fill="${th.dark ? '#0d0d0d' : th.bg}" stroke="${th.dark ? '#0d0d0d' : th.bg}" stroke-width="3.2" stroke-linejoin="round" opacity="${th.dark ? 0.85 : 0.95}">${body}</g>`;
    this.ic = h('div', 'g-mv-ic', el);
    this.ic.innerHTML = svg(`${halo}<g fill="${o.color}">${body}</g>`);
  }
  /** Screen heading at fraction f: blends three look-ahead windows so turns are anticipated, never jittery. */
  heading(f) {
    const m = this.line.metric, s = this.scene, base = Math.max(0.0012, 1.5 / (this.line.km * 1000 + 1));
    let vx = 0, vy = 0;
    for (const [k, w] of [[1, 1], [3, 0.55], [7, 0.3]]) {
      const d = base * k, a = s.project(m.at(clamp(f - d))), b = s.project(m.at(clamp(f + d)));
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
      if (L > 1e-6) { vx += (dx / L) * w; vy += (dy / L) * w; }
    }
    return vx || vy ? Math.atan2(vy, vx) + Math.PI / 2 : 0;
  }
  update(t) {
    const fadeIn = prog(t, this.at, 0.55);
    const out = this.end === null ? 0 : prog(t, this.end, this.outDur);
    const f = this.frac(t);
    const pt = this.scene.project(this.line.metric.at(f));
    if (t < this.at || out >= 1 || !pt.visible) { this.el.style.display = 'none'; return; }
    this.el.style.display = '';
    const rot = this.o.rotate ? this.heading(f) : 0;
    const sc = (0.55 + 0.45 * expo(fadeIn)) * (1 - 0.3 * getEase('inCubic')(out));
    this.el.style.transform = `translate(${pt.x.toFixed(2)}px, ${pt.y.toFixed(2)}px)`;
    const tf = `rotate(${rot.toFixed(4)}rad) scale(${sc.toFixed(4)})`;
    this.ic.style.transform = tf;
    if (this.sh) this.sh.style.transform = `translate(${px(this.shOff[0] * sc)}, ${px(this.shOff[1] * sc)}) ${tf}`;
    this.el.style.opacity = (getEase('outCubic')(fadeIn) * (1 - getEase('inOutCubic')(out)) * pt.fade).toFixed(4);
  }
}

/** DOM scaffolding: stage layers, the 3×3 anchor grid, scrims, vignette and grain. */
export class Overlay {
  constructor(scene, stage) {
    this.scene = scene;
    const { width: W, height: H, theme, cfg } = scene;
    this.u = Math.min(W, H) / 1080;
    stage.style.setProperty('--u', this.u);
    stage.style.setProperty('--bg', theme.bg);
    stage.style.setProperty('--fg', theme.fg);
    stage.style.setProperty('--accent', theme.accent);
    stage.style.setProperty('--halo', theme.dark ? rgba(theme.bg, 0.9) : rgba(theme.bg, 0.92));
    stage.style.setProperty('--shade', theme.dark ? 'rgba(0,0,0,.55)' : 'rgba(0,0,0,.22)');
    stage.style.setProperty('--m', (cfg.margin ?? 72) * this.u + 'px');
    if (!theme.dark) stage.classList.add('light');
    // Fast path (Chrome's HTML-in-canvas): the overlay lives inside a canvas and is drawn into it on top
    // of the map, so a finished frame is one canvas whose pixels can be read back directly — no
    // screenshot, no PNG. Without the API the overlay is ordinary DOM over the map and frames are screenshots.
    const q = new URLSearchParams(location.search);
    const can = 'drawElementImage' in CanvasRenderingContext2D.prototype && 'requestPaint' in HTMLCanvasElement.prototype;
    let root;
    if (can && !q.has('nocomp')) {
      const dpr = window.devicePixelRatio || 1;
      const comp = (this.comp = h('canvas', 'comp', stage));
      comp.setAttribute('content', 'drawable');
      comp.width = Math.round(W * dpr);
      comp.height = Math.round(H * dpr);
      this.ctx = comp.getContext('2d', { alpha: false, willReadFrequently: q.get('wrf') === '1' });
      root = h('div', 'ov', comp);
      root.setAttribute('drawable', '');
      root.style.width = W + 'px';
      root.style.height = H + 'px';
      stage.classList.add('fast');
      this.yuv = q.has('rgba') ? null : YuvPacker.create(comp.width, comp.height);
    } else root = h('div', 'ov', stage);
    this.root = root;
    // globe: empty space past the limb is repainted in the background colour, so base-map labels that
    // straddle the edge (MapLibre places them by their anchor) don't hang off the planet
    // (not with config.atmosphere, whose glow lives out there)
    this.space = scene.cfg.globe && !(scene.cfg.atmosphere > 0) ? h('div', 'space', root) : null;
    this.sphere = scene.cfg.globe ? h('div', 'sphere', root) : null;
    if (this.sphere) { h('i', 'sphere-atm', this.sphere); h('i', 'sphere-rim', this.sphere); }
    // horizon haze for pitched shots (terrain fogs by itself)
    this.haze = scene.cfg.terrain ? null : h('div', 'haze', root);
    if (this.haze) this.haze.style.display = 'none';
    this.scrim = h('div', 'scrims', root);
    this.geo = h('div', 'geo', root);
    this.ui = h('div', 'ui', root);
    this.free = h('div', 'free', root);
    this.anchors = {};
    this.post = h('div', 'post', root);
  }
  /** Draw map + overlay into the compositing canvas. Resolves once the overlay's latest state is in it. */
  compose() {
    if (!this.comp) return Promise.resolve();
    return new Promise((res) => {
      let done = false;
      const go = () => { if (done) return; done = true; this.comp.onpaint = null; this.draw(); res(); };
      this.comp.onpaint = go; // element snapshots are refreshed for the paint event
      this.comp.requestPaint();
      setTimeout(() => { if (!done) { this.scene.warn('compositor paint event did not fire; frame drawn from the last snapshot'); go(); } }, 1000);
    });
  }
  draw() {
    const c = this.ctx, w = this.comp.width, hh = this.comp.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.filter = 'none';
    c.globalAlpha = 1;
    c.fillStyle = this.scene.theme.bg;
    c.fillRect(0, 0, w, hh);
    const mapCanvas = this.scene.map.getCanvas();
    c.drawImage(mapCanvas, 0, 0, w, hh);
    // Bloom, two octaves: a quarter-size copy with a soft threshold (only bright, saturated strokes
    // survive the contrast curve) gives a tight glow; an eighth-size copy of that gives the wide haze.
    // It is high-passed first (bright minus twice its wide local mean, clamped at 0): thin strokes, points
    // and labels keep their light, while large flat fills (a choropleth, a big accent area) cancel out,
    // edges included, instead of hazing the whole region. Subtraction is done as invert(invert(A) + 2·L).
    const post = this.postCfg || {};
    if (post.bloom > 0) {
      const bw = Math.round(w / 4), bh = Math.round(hh / 4), cw = Math.round(w / 8), ch = Math.round(hh / 8);
      if (!this.bloomCv) {
        const mk = (W, H) => { const cv = document.createElement('canvas'); cv.width = W; cv.height = H; return [cv, cv.getContext('2d', { alpha: false })]; };
        [this.bloomCv, this.bloomCtx] = mk(bw, bh);
        [this.bloomCv2, this.bloomCtx2] = mk(cw, ch);
        [this.bloomSrc, this.bloomSrcCtx] = mk(bw, bh);
        [this.bloomMean, this.bloomMeanCtx] = mk(Math.round(w / 16), Math.round(hh / 16));
        [this.bloomHp, this.bloomHpCtx] = mk(bw, bh);
      }
      const b = this.bloomCtx, b2 = this.bloomCtx2, a = this.bloomSrcCtx, m = this.bloomMeanCtx, hp = this.bloomHpCtx;
      a.filter = 'brightness(0.95) contrast(2.1)';
      a.drawImage(mapCanvas, 0, 0, bw, bh);
      m.filter = `blur(${Math.max(1.5, w / 640).toFixed(1)}px)`;
      m.drawImage(this.bloomSrc, 0, 0, this.bloomMean.width, this.bloomMean.height);
      hp.globalCompositeOperation = 'source-over';
      hp.filter = 'invert(1)';
      hp.drawImage(this.bloomSrc, 0, 0);
      hp.filter = 'none';
      hp.globalCompositeOperation = 'lighter';
      hp.drawImage(this.bloomMean, 0, 0, bw, bh);
      hp.drawImage(this.bloomMean, 0, 0, bw, bh);
      hp.globalCompositeOperation = 'source-over';
      b.filter = `invert(1) blur(${Math.max(1.5, w / 520).toFixed(1)}px)`;
      b.drawImage(this.bloomHp, 0, 0);
      b2.filter = `blur(${Math.max(2, w / 420).toFixed(1)}px)`;
      b2.drawImage(this.bloomCv, 0, 0, cw, ch);
      c.globalCompositeOperation = 'screen';
      c.imageSmoothingQuality = 'high';
      c.globalAlpha = Math.min(1, post.bloom * 1.6);
      c.drawImage(this.bloomCv, 0, 0, w, hh);
      c.globalAlpha = Math.min(1, post.bloom * 1.9);
      c.drawImage(this.bloomCv2, 0, 0, w, hh);
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
    }
    const t = this.time ?? 0;
    postMap(this, c, mapCanvas, w, hh, t);
    c.drawElementImage(this.root, 0, 0, w, hh);
    postFrame(this, c, w, hh, t);
    // optional fade from / to the background colour at the ends of the video
    const f = this.scene.cfg.fade, d = this.scene.duration;
    if (f) {
      const a = Math.max(f.in ? 1 - clamp(t / f.in) : 0, f.out ? clamp((t - (d - f.out)) / f.out) : 0);
      if (a > 0) { c.globalAlpha = a * a * (3 - 2 * a); c.fillStyle = this.scene.theme.bg; c.fillRect(0, 0, w, hh); c.globalAlpha = 1; }
    }
  }
  /** Running average of sub-frames for motion blur: call after each sub-frame k (1-based); last = write the mean back. */
  accumulate(k, last = false) {
    const w = this.comp.width, hh = this.comp.height;
    if (!this.acc) { this.acc = document.createElement('canvas'); this.acc.width = w; this.acc.height = hh; this.accCtx = this.acc.getContext('2d', { alpha: false }); }
    this.accCtx.globalAlpha = 1 / k;
    this.accCtx.drawImage(this.comp, 0, 0);
    if (last) { this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.globalAlpha = 1; this.ctx.filter = 'none'; this.ctx.globalCompositeOperation = 'source-over'; this.ctx.drawImage(this.acc, 0, 0); }
  }
  /** The finished frame as raw bytes for the encoder: planar YUV 4:2:0 when the GPU can pack it, else RGBA. */
  pixels() { return this.yuv ? this.yuv.pack(this.comp) : this.ctx.getImageData(0, 0, this.comp.width, this.comp.height).data; }
  anchor(pos) {
    const ok = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'];
    if (!ok.includes(pos)) throw new Error(`Unknown pos "${pos}". Valid: ${ok.join(', ')} or [x, y] in px`);
    return (this.anchors[pos] ??= h('div', 'anchor a-' + pos, this.ui));
  }
  finish() {
    const { theme, cfg } = this.scene;
    const s = cfg.scrim === false ? 0 : cfg.scrim === true || cfg.scrim == null ? 0.4 : cfg.scrim;
    const used = Object.keys(this.anchors);
    const sT = theme.dark ? s : s * 0.55;
    // eased (not linear) ramps: a linear gradient shows a visible edge where it stops
    const ramp = (dir, a) => `linear-gradient(${dir}, ${[0, 0.2, 0.4, 0.6, 0.8, 1].map((q) => `${rgba(theme.bg, +(a * (1 - smooth(q))).toFixed(4))} ${q * 100}%`).join(', ')})`;
    if (s > 0) {
      if (used.some((a) => a[0] === 'b')) h('div', 'scrim scrim-b', this.scrim).style.background = ramp('to top', s);
      if (used.some((a) => a[0] === 't')) h('div', 'scrim scrim-t', this.scrim).style.background = ramp('to bottom', sT * 0.9);
    }
    // Grain is static by default (a paper-like texture that also dithers dark gradients): it costs almost
    // no bitrate. post.grainMotion = true re-seeds it every frame for a filmic look at ~2× the file size.
    const post = { vignette: 0.3, grain: 0.022, grainMotion: false, bloom: theme.dark ? 0.2 : 0, ...(cfg.post || {}) };
    this.postCfg = post;
    this.grainMotion = post.grainMotion;
    if (post.vignette > 0) {
      const vc = theme.dark ? '#000' : theme.fg, va = post.vignette * (theme.dark ? 1 : 0.3);
      // a long, eased falloff that starts well inside the frame: felt, not seen
      const st = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1].map((q) => `${rgba(vc, +(va * q ** 2.2).toFixed(4))} ${(38 + q * 92).toFixed(1)}%`);
      h('div', 'vignette', this.post).style.background = `radial-gradient(ellipse 72% 78% at 50% 47%, ${st.join(', ')})`;
    }
    if (post.grain > 0) {
      this.grain = h('div', 'grain', this.post);
      this.grain.style.backgroundImage = `url(${noiseTile(post.grain)})`;
    }
    if (cfg.credit !== false) h('div', 'credit', this.post, [cfg.credit && cfg.credit !== true ? cfg.credit : null, '© OpenStreetMap'].filter(Boolean).join(' · '));
    postSetup(this, post); // after the credit: transitions and letterbox bars go over it
  }
  /** Limb shading, a key-lit rim and a thin atmosphere so the globe reads as a lit planet in space. */
  globe(tr, cam) {
    const R = tr.worldSize / (2 * Math.PI) / Math.cos((cam.center[1] * Math.PI) / 180), cd = tr.cameraToCenterDistance, d = R + cd;
    const r = (cd * R) / Math.sqrt(d * d - R * R);
    const a = clamp((5.2 - cam.zoom) / 1.2) * clamp(1 - cam.pitch / 25);
    const s = this.sphere.style;
    s.display = a > 0.001 ? '' : 'none';
    s.opacity = a;
    s.width = s.height = 2 * r + 'px';
    s.left = this.scene.width / 2 - r + 'px';
    s.top = this.scene.height / 2 - r + 'px';
    s.setProperty('--r', r.toFixed(1) + 'px');
    // the disc is only where the overlay puts it while the camera looks straight down at it
    if (!this.space) return;
    const m = clamp(1 - cam.pitch / 20) * this.scene._globeness(), sp = this.space.style, u = this.u;
    const cx = this.scene.width / 2, cy = this.scene.height / 2;
    if (m < 0.002 || r > Math.hypot(cx, cy) + 4 * u) { sp.display = 'none'; return; }
    sp.display = '';
    sp.opacity = m.toFixed(4);
    // an eased ramp over the outer few percent: what the limb shading leaves of a straddling label fades out too
    const Re = r + 1.5 * u, a0 = 1 - Math.max(0.07 * r, 8 * u) / Re, bg = this.scene.theme.bg;
    sp.background = `radial-gradient(circle ${Re.toFixed(1)}px at ${cx}px ${cy}px, ${[0, 0.2, 0.4, 0.6, 0.8, 1].map((q) => `${rgba(bg, +(q ** 1.7).toFixed(3))} ${(100 * (a0 + (1 - a0) * q)).toFixed(3)}%`).join(', ')})`;
  }
  /**
   * Without terrain MapLibre does not fog, so a steep pitch ends in a hard cut where the map stops. A band
   * of the sky's horizon colour hugs that line (its screen y comes from the transform, so it is right at
   * any pitch and offset) and fades down over the far map. Pure function of the camera; under pins and text.
   */
  horizon(tr) {
    const e = this.haze;
    if (!e) return;
    const H = this.scene.height, p = tr.pitch ?? 0, g = this.scene._globeness();
    const k = smooth(clamp((p - 56) / 16)) * (1 - g) * (this.postCfg?.haze ?? 1);
    const cd = tr.cameraToCenterDistance, rad = Math.PI / 180;
    // = MapLibre's getMercatorHorizon(): how far above the centre point the map surface ends
    const hz = cd * Math.min(Math.tan((90 - p) * rad) * 0.85, Math.tan((89.25 - p) * rad));
    const y = (tr.centerPoint?.y ?? H / 2) - hz, band = 0.14 * H, above = 0.03 * H;
    if (k < 0.002 || !isFinite(y) || y + band < 0 || y - above > H) { e.style.display = 'none'; return; }
    if (!this._hazeKey) {
      // gradient shape fixed in % of the element; only position and strength move per frame
      const c = this.scene.theme.sky.horizon, f = above / (above + band);
      const st = [[0, 0], [f * 0.5, 0.55], [f, 1]];
      for (const q of [0.08, 0.2, 0.35, 0.5, 0.65, 0.8, 1]) st.push([f + (1 - f) * q, (1 - smooth(q)) ** 1.25]);
      e.style.background = `linear-gradient(to bottom, ${st.map(([q, a]) => `${rgba(c, +(0.94 * a).toFixed(4))} ${(q * 100).toFixed(2)}%`).join(', ')})`;
      e.style.height = above + band + 'px';
      this._hazeKey = 1;
    }
    e.style.display = '';
    const roll = tr.roll || 0;
    if (roll) {
      // camera roll turns the whole image about the centre point: turn the band with it (made wider so its
      // ends stay off-frame)
      const cx = tr.centerPoint?.x ?? this.scene.width / 2, cy = tr.centerPoint?.y ?? H / 2, W = this.scene.width;
      e.style.left = -W + 'px'; e.style.width = 3 * W + 'px';
      e.style.transformOrigin = `${(cx + W).toFixed(2)}px ${(cy - y + above).toFixed(2)}px`;
      e.style.transform = `translateY(${(y - above).toFixed(2)}px) rotate(${(-roll).toFixed(3)}deg)`;
      this._hazeRolled = true;
    } else {
      if (this._hazeRolled) { e.style.left = e.style.width = e.style.transformOrigin = ''; this._hazeRolled = false; }
      e.style.transform = `translateY(${(y - above).toFixed(2)}px)`;
    }
    e.style.opacity = k.toFixed(4);
  }
  frame(i) {
    if (!this.grain || !this.grainMotion) return;
    const r = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    this.grain.style.backgroundPosition = `${Math.floor(r(i) * 384)}px ${Math.floor(r(i + 0.5) * 384)}px`;
  }
}

function noiseTile(strength) {
  const n = 256, c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d'), img = x.createImageData(n, n);
  let seed = 1337;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < n * n; i++) {
    const v = rnd() < 0.5 ? 0 : 255;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = rnd() * rnd() * 255 * strength * 2.2;
  }
  x.putImageData(img, 0, 0);
  return c.toDataURL();
}
