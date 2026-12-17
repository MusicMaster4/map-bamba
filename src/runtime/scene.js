// Scene: the object a scene file receives as `s`. Everything is declared up front against a
// timeline; rendering is a pure function of time (seek(t)), so frames can be rendered in any
// order and in parallel.
import { Map as MapLibreMap, LngLat, MercatorCoordinate, setNow, getWorkerCount, setWorkerCount } from 'maplibre-gl';
import { EASE, ease as getEase, prog, clamp, lerp } from './ease.js';
import * as geo from './geo.js';
import * as color from './color.js';
import { buildStyle, resolveTheme, PALETTE, THEMES } from './style.js';
import { Camera } from './camera.js';
import { LineEl, AreaEl, PointsEl, ExtrudeEl, ArcsEl, ChoroplethEl, RippleEl, BarsEl } from './layers.js';
import { Overlay, TextEl, CounterEl, LegendEl, TimebarEl, RoutebarEl, ScalebarEl, ProfileEl, PinEl, PingEl, SpotlightEl, MoverEl, TEXT_IN, TEXT_OUT, ICONS } from './overlay.js';
import * as data from './data.js';
import { recipeFor } from '../recipes/index.js';
import { runAudit } from './audit/index.js';
import { layoutPins } from './layout.js';
import { MarkEl, ArrowEl, MeasureEl } from './sketch.js';
import { ThrustEl, DaylightEl } from './flows.js';
import { LocatorEl, RampEl } from './inset.js';
import { PathTextEl, AreaLabelEl } from './maptext.js';
import { HeatEl, HexbinEl } from './density.js';
import { TransitionEl } from './post.js';

export const DEFAULTS = {
  duration: 20, fps: 30, size: [1920, 1080],
  theme: 'ink', lang: 'en', locale: 'en-US',
  labels: 'all', roads: true, rail: true, boundaries: true, landcover: true,
  buildings: '2d', hillshade: true, terrain: false, globe: false, graticule: false,
  scrim: true, credit: true, margin: 72,
};
const TILEJSON = 'https://tiles.openfreemap.org/planet';
const proxied = (url) => (/^https?:/.test(url) && !url.startsWith(location.origin) ? location.origin + '/__fetch?url=' + encodeURIComponent(url) : url);

export class Scene {
  constructor(cfg = {}, sceneUrl = location.href) {
    this.cfg = { ...DEFAULTS };
    this.sceneUrl = sceneUrl;
    /** Colours: accents (signal, amber, ice, mint, rose, violet), neutrals (paper, dim) and theme (bg, fg, accent). */
    this.c = { ...PALETTE, mix: color.mix, alpha: color.rgba };
    this.configure(cfg);
    this.geo = geo;
    this.t = 0;
    this.camera = new Camera(this);
    this.mapEls = [];
    this.domEls = [];
    this.warnings = [];
    this._n = 0;
    this._bldg = null;
    this.stats = { seeks: 0, redraws: 0 };
  }
  /**
   * Change config from inside the scene function (same keys as `export const config`). Call it first,
   * before creating elements — they take their default colours from the theme at creation.
   */
  configure(cfg = {}) {
    if (this.mounted) throw new Error('s.configure() must be called before the scene is built');
    const unknown = Object.keys(cfg).filter((k) => !(k in DEFAULTS) && !['bg', 'fg', 'accent', 'post', 'atmosphere', 'fade'].includes(k));
    if (unknown.length) throw new Error(`Unknown config key(s): ${unknown.join(', ')}. Valid: ${Object.keys(DEFAULTS).join(', ')}, bg, fg, accent, post, fade`);
    for (const [k, v] of Object.entries(cfg)) if (v !== undefined) this.cfg[k] = v;
    this.duration = this.cfg.duration;
    this.fps = this.cfg.fps;
    [this.width, this.height] = this.cfg.size;
    const ov = {};
    for (const k of ['bg', 'fg', 'accent']) if (this.cfg[k]) ov[k] = this.cfg[k];
    this.theme = resolveTheme(this.cfg.theme, ov, { globe: !!this.cfg.globe });
    Object.assign(this.c, { bg: this.theme.bg, fg: this.theme.fg, accent: this.theme.accent });
    return this;
  }
  /** Apply the keys every brief shares (lang, accent, theme, bg, duration, size, credit) plus `extra` config. */
  brief(P = {}, extra = {}) {
    const lang = P.lang || 'en';
    const locale = P.locale || { pt: 'pt-BR', en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', it: 'it-IT' }[lang] || 'en-US';
    const size = P.size === 'vertical' ? [1080, 1920] : P.size === 'square' ? [1080, 1080] : P.size;
    return this.configure({ ...extra, duration: P.duration ?? 20, lang, locale, theme: P.theme, bg: P.bg, fg: P.fg, accent: P.accent ? PALETTE[P.accent] || P.accent : undefined, size, credit: P.credit ?? extra.credit });
  }
  /** Run a recipe inside a scene, then add to it: const { line } = await s.recipe({ recipe: 'route', stops: [...] }) */
  recipe(P) { return recipeFor(P).default(this, P); }
  uid(p) { return `${p}-${++this._n}`; }
  /** Set the time cursor: calls that omit `at` start here. */
  at(t) { this.t = t; return this; }
  /** Advance the time cursor. */
  wait(d) { this.t += d; return this; }

  // ---- data (all cached on disk after the first run) ----
  geocode(q) { return data.geocode(q); }
  place(q, o) { return data.place(q, o); }
  route(points, o) { return data.route(points, o); }
  pois(o) { return data.pois(o); }
  countries(...codes) { return data.countries(...codes); }
  load(url) { return data.load(url, this.sceneUrl); }
  /** Great-circle path between two points (for flights, shipping lanes). */
  arc(a, b, n = 160) { return geo.greatCircle(a, b, n); }

  // ---- map-space elements ----
  _m(el) { this.mapEls.push(el); return el; }
  _d(el) { this.domEls.push(el); return el; }
  line(geom, o) { return this._m(new LineEl(this, geom, o)); }
  area(geom, o) { return this._m(new AreaEl(this, geom, o)); }
  points(items, o) { return this._m(new PointsEl(this, items, o)); }
  extrude(geom, o) { return this._m(new ExtrudeEl(this, geom, o)); }
  /** Many origin → destination flows drawn with a stagger: s.arcs([[from, to], …] | [{ from, to, … }], o). */
  arcs(pairs, o) { return this._m(new ArcsEl(this, pairs, o)); }
  /** Regions coloured by value, revealed one by one: s.choropleth(features, { value, colors, order, stagger }). */
  choropleth(features, o) { return this._m(new ChoroplethEl(this, features, o)); }
  /** Waves expanding from a point to a real radius in km: s.ripple([lng, lat], { radius, count, rings }). */
  ripple(center, o) { return this._m(new RippleEl(this, center, o)); }
  /** Columns rising from points by value (2.5D): s.bars(items, { value, max, size }). */
  bars(items, o) { return this._m(new BarsEl(this, items, o)); }
  /** Grow the 3D buildings out of the ground (needs config.buildings = '3d'): { at, dur, ease }. */
  buildingsRise(o = {}) { this._bldg = { at: o.at ?? this.t, dur: o.dur ?? 2.5, ease: getEase(o.ease || 'outQuart') }; return this; }

  // ---- map-space storytelling devices (flows.js) ----
  /** Tapered arrow growing along a path — an advance, a migration, a storm track: s.thrust(path, { width, at, dur }). */
  thrust(path, o) { return this._m(new ThrustEl(this, path, o)); }
  /** Night side of the Earth for a date/time, moving as time runs: s.daylight({ date } | { from, to, at, dur }). */
  daylight(o) { return this._m(new DaylightEl(this, o)); }

  // ---- atlas typography, drawn inside the map (maptext.js) ----
  /** Text set along a path (a river, a road, a border): s.pathText(geom | line, 'Rio São Francisco', o). */
  pathText(geom, text, o) { return this._m(new PathTextEl(this, geom, text, o)); }
  /** Spaced caps spread across a region, the way atlases name them: s.areaLabel(geom | place, 'AMAZÔNIA', o). */
  areaLabel(geom, text, o) { return this._m(new AreaLabelEl(this, geom, text, o)); }

  // ---- density (density.js) ----
  /** Heat surface building up from points: s.heat(points, { radius, weight, at, dur }). */
  heat(points, o) { return this._m(new HeatEl(this, points, o)); }
  /** Points binned into hexagons, as flat cells or 2.5D columns: s.hexbin(points, { size: km, value, height }). */
  hexbin(points, o) { return this._m(new HexbinEl(this, points, o)); }

  // ---- geo-anchored DOM ----
  pin(lnglat, text, o) { return this._d(new PinEl(this, lnglat, text, o)); }
  label(lnglat, text, o = {}) { return this._d(new PinEl(this, lnglat, text, { kind: 'none', side: 'center', style: 'place', ...o })); }
  mover(line, o) { return this._d(new MoverEl(this, line, o)); }
  /** Sonar rings at a place: { at, count, every, size, color, width, dot } */
  ping(lnglat, o) { return this._d(new PingEl(this, lnglat, o)); }
  /** Dim everything but a soft circle on a place, an area or a drawing line's head: { at, dur, end, radius, dim, feather } */
  spotlight(target, o) { return this._d(new SpotlightEl(this, target, o)); }

  // ---- hand-drawn annotations (sketch.js) ----
  /** A hand-drawn mark on a place, an area or a label: s.mark(target, { shape: 'circle' | 'underline' | 'cross' | … }). */
  mark(target, o) { return this._d(new MarkEl(this, target, o)); }
  /** A hand-drawn arrow pointing at something, with an optional note at its tail: s.arrow(from, to, o). */
  arrow(from, to, o) { return this._d(new ArrowEl(this, from, to, o)); }
  /** A dimension line between two places with the real distance written on it: s.measure(a, b, o). */
  measure(a, b, o) { return this._d(new MeasureEl(this, a, b, o)); }

  // ---- screen-space DOM ----
  text(str, o) { return this._d(new TextEl(this, str, o)); }
  title(str, o = {}) { return this.text(str, { style: 'title', ...o }); }
  caption(str, o = {}) { return this.text(str, { style: 'caption', ...o }); }
  note(str, o = {}) { return this.text(str, { style: 'note', in: 'fade', ...o }); }
  counter(o) { return this._d(new CounterEl(this, o)); }
  /** Any value that changes with time: s.ticker({ value: (t) => string|number, … }) */
  ticker(o) { return this.counter(o); }
  /** Date readout running from → to: { from, to, at, dur, format: Intl options | (date) => string, pos } */
  date(o = {}) {
    if (o.from == null || o.to == null) throw new Error('s.date(): pass { from, to } (dates or ISO strings)');
    const a = +new Date(o.from), b = +new Date(o.to);
    const f = typeof o.format === 'function' ? o.format : ((fmt) => (d) => fmt.format(d))(new Intl.DateTimeFormat(this.cfg.locale, { timeZone: 'UTC', ...(o.format || { month: 'short', year: 'numeric' }) }));
    const e = getEase(o.ease || 'linear'), at = o.at ?? this.t, dur = o.dur ?? 10;
    const { from: _f, to: _t, format: _fmt, ease: _e, ...rest } = o;
    return this.counter({ size: 64, ...rest, at, value: (t) => f(new Date(lerp(a, b, e(prog(t, at, dur))))) });
  }
  legend(items, o) { return this._d(new LegendEl(this, items, o)); }
  timebar(o) { return this._d(new TimebarEl(this, o)); }
  /** Journey strip filling with a line's draw: (line, { stops: [{ at: [lng,lat] | 0..1, label, sub }], km, pos, width }) */
  routebar(line, o) { return this._d(new RoutebarEl(this, line, o)); }
  /** Scale bar that stays true as the camera moves: { pos, units: 'metric'|'imperial', max, north } */
  scalebar(o) { return this._d(new ScalebarEl(this, o)); }
  /** Value sparkline (elevation…) filling with a line's draw: (line, values, { unit, label, pos, width, height }) */
  profile(line, values, o) { return this._d(new ProfileEl(this, line, values, o)); }

  // ---- cartographic furniture (inset.js) ----
  /** Locator inset: a small outline of the country / continent with the current view marked: s.locator({ pos, region }). */
  locator(o) { return this._d(new LocatorEl(this, o)); }
  /** Gradient legend for a choropleth / heat scale: s.ramp(choropleth | { colors, domain, scale }, { pos, unit }). */
  ramp(source, o) { return this._d(new RampEl(this, source, o)); }

  // ---- editing (post.js) ----
  /** A transition laid over a camera cut: s.transition({ at, dur, kind }). */
  transition(o) { return this._d(new TransitionEl(this, o)); }

  /** Screen position of a coordinate: { x, y, visible }. `alt` (metres) lifts the point off the ground (flat maps only). */
  project(lnglat, alt = 0) {
    if (alt && !this.cfg.globe) {
      const m = this._tr().getProjectionDataForCustomLayer(false).mainMatrix;
      const c = MercatorCoordinate.fromLngLat({ lng: lnglat[0], lat: lnglat[1] }, alt);
      const w = m[3] * c.x + m[7] * c.y + m[11] * c.z + m[15];
      const x = ((m[0] * c.x + m[4] * c.y + m[8] * c.z + m[12]) / w * 0.5 + 0.5) * this.width;
      const y = (0.5 - (m[1] * c.x + m[5] * c.y + m[9] * c.z + m[13]) / w * 0.5) * this.height;
      return { x, y, visible: w > 0 && x > -200 && y > -200 && x < this.width + 200 && y < this.height + 200, fade: 1 };
    }
    let lng = lnglat[0];
    if (!this.cfg.globe) { const c = this.map.getCenter().lng; while (lng - c > 180) lng -= 360; while (lng - c < -180) lng += 360; } // nearest world copy
    const p = this.map.project([lng, lnglat[1]]);
    let visible = p.x > -200 && p.y > -200 && p.x < this.width + 200 && p.y < this.height + 200, fade = 1;
    if (visible && this.cfg.globe) {
      const tr = this._tr();
      if (tr?.isLocationOccluded) visible = !tr.isLocationOccluded(new LngLat(lnglat[0], lnglat[1]));
      else this.warn('globe occlusion test unavailable in this MapLibre build');
      if (visible) fade = this._limb(lnglat, tr);
      if (fade <= 0.001) visible = false;
    }
    return { x: p.x, y: p.y, visible, fade };
  }
  /**
   * Globe: 1 on the face of the planet, easing to 0 as a point nears the limb (seen at a grazing angle),
   * so geo-anchored DOM fades out before the edge instead of being cut by it. 1 on flat maps.
   */
  _limb(lnglat, tr = this._tr()) {
    const g = this._globeness();
    if (g <= 0 || !tr) return 1;
    const r = Math.PI / 180, c = this.map.getCenter(), L0 = c.lng * r, B0 = c.lat * r;
    const R = tr.worldSize / (2 * Math.PI) / Math.cos(B0), q = tr.cameraToCenterDistance / R;
    const p = (tr.pitch || 0) * r, b = (tr.bearing || 0) * r;
    const v = (l, B) => [Math.cos(B) * Math.cos(l), Math.cos(B) * Math.sin(l), Math.sin(B)];
    const n = v(L0, B0), east = [-Math.sin(L0), Math.cos(L0), 0], north = [-Math.sin(B0) * Math.cos(L0), -Math.sin(B0) * Math.sin(L0), Math.cos(B0)];
    // camera, in globe radii: above the centre point, tilted back by the pitch, against the bearing
    const P = [0, 1, 2].map((i) => n[i] + q * (Math.cos(p) * n[i] - Math.sin(p) * (Math.cos(b) * north[i] + Math.sin(b) * east[i])));
    const m = v(lnglat[0] * r, lnglat[1] * r), d = [P[0] - m[0], P[1] - m[1], P[2] - m[2]];
    const s = (d[0] * m[0] + d[1] * m[1] + d[2] * m[2]) / Math.hypot(...d); // sine of the camera's elevation seen from the point
    const k = clamp((s - 0.04) / 0.42);
    return 1 - g * (1 - k * k * (3 - 2 * k));
  }

  globeZoomFix(lat, zoom) { return this.cfg.globe ? Math.log2(Math.cos((lat * Math.PI) / 180)) * clamp((7 - zoom) / 2.5) : 0; }
  _tr() { return this.map._camera?._transform || this.map.transform; }
  /** 0 flat … 1 sphere: how much of the globe is left at the current zoom (globe blends to mercator when close). */
  _globeness() {
    if (!this.cfg.globe) return 0;
    const s = this.map?.style?.projection?.transitionState;
    if (typeof s === 'number' && isFinite(s)) return clamp(s);
    const tr = this._tr();
    return clamp(tr?._projection?._globeness ?? tr?._globeness ?? 1);
  }

  // ---- lifecycle ----
  async mount(stage) {
    const cfg = this.cfg, th = this.theme;
    stage.style.width = this.width + 'px';
    stage.style.height = this.height + 'px';
    this.overlay = new Overlay(this, stage);
    const tj = await (await fetch(proxied(TILEJSON))).json();
    const style = buildStyle(th, cfg, tj.tiles[0]);
    style.state = { bldg: { default: 1 } };
    // A pin's label names its place: the base map's own label for that name would peek out from under
    // it ("Paris" under the "Paris" pin), so those base labels are left out for the whole video.
    const named = [...new Set(this.domEls.filter((e) => e instanceof PinEl && typeof e.text === 'string' && e.text.trim()).map((e) => e.text.trim().toLowerCase()))];
    if (named.length) {
      // any of the feature's names may be the one the pin uses (the map shows "Versalhes", the pin says "Versailles")
      const keys = [...new Set(['name', 'name:latin', 'name_int', 'name:en', 'name_en', `name:${cfg.lang}`])];
      const drop = ['!', ['any', ...keys.map((k) => ['in', ['downcase', ['to-string', ['coalesce', ['get', k], '']]], ['literal', named]])]];
      for (const l of style.layers) {
        if (l.type !== 'symbol' || !l.id.startsWith('label-') || !l.layout?.['text-field']) continue;
        l.filter = l.filter ? ['all', l.filter, drop] : drop;
      }
    }
    if (cfg.globe) {
      style.projection = { type: 'globe' };
      const atm = cfg.atmosphere ?? 0;
      style.sky['atmosphere-blend'] = ['interpolate', ['linear'], ['zoom'], 0, atm, 5, atm, 7, 0];
    }
    if (cfg.terrain) style.terrain = { source: 'dem', exaggeration: cfg.terrain === true ? 1.3 : cfg.terrain };
    // tiles entering the view usually arrive several at a time: parse them in parallel
    const wc = +new URLSearchParams(location.search).get('mlw') || 4;
    this.stats.mlWorkersBefore = getWorkerCount();
    if (getWorkerCount() < wc) setWorkerCount(wc);
    const map = (this.map = new MapLibreMap({
      container: stage.querySelector('#map'), style, interactive: false, attributionControl: false,
      center: [0, 20], zoom: 1.6, maxPitch: 85, fadeDuration: 250, renderWorldCopies: true,
      canvasContextAttributes: { antialias: true, preserveDrawingBuffer: new URLSearchParams(location.search).get('pdb') !== '0', powerPreference: 'high-performance' },
      transformRequest: (url) => ({ url: proxied(url) }),
      maxTileCacheZoomLevels: 8, pixelRatio: window.devicePixelRatio,
    }));
    map.on('error', (e) => { const m = String(e?.error?.message || e?.error || e); if (!/404|AbortError/.test(m)) this.warn('map: ' + m); });
    await new Promise((res, rej) => { map.once('load', res); setTimeout(() => rej(new Error('Map did not load within 60s.' + (this.warnings.length ? ' Problems: ' + this.warnings.join(' | ') : ' Check network access to tiles.openfreemap.org.'))), 60000); });
    // We drive every frame with map.redraw(); MapLibre's own requestAnimationFrame renders would only
    // repeat work on the GPU. Its repaint requests become a wake-up signal for seek() instead.
    map.triggerRepaint = () => { if (this._drawing) return; const w = this._wake; if (w) { this._wake = null; w(); } };
    if (cfg.graticule) {
      map.addSource('graticule', { type: 'geojson', data: geo.graticule(cfg.graticule === true ? 15 : cfg.graticule) });
      map.addLayer({ id: 'graticule', type: 'line', source: 'graticule', paint: { 'line-color': th.k(th.dark ? 0.3 : 0.4), 'line-width': 0.7, 'line-opacity': 0.5 } }, '@mid');
    }
    for (const el of this.mapEls) el.mount(map);
    this.camera.resolve();
    await Promise.all(this.domEls.map((el) => el.ready)); // elements that read data at creation (s.locator's outlines)
    for (const el of this.domEls) el.mount();
    this.overlay.finish();
    await Promise.all(['500 20px Archivo', '400 20px Newsreader', 'italic 400 20px Newsreader', '500 20px "JetBrains Mono"'].map((f) => document.fonts.load(f, 'Aáç0')));
    await document.fonts.ready;
    this.mounted = true;
    this.layout();
  }

  /** Rectangles (stage px) of the screen-anchored elements visible at time t. */
  _screenBoxes(t) {
    const o = this.overlay.root.getBoundingClientRect(), k = this.width / (o.width || this.width), out = [];
    for (const el of this.domEls) if (el.place && el.el) el.update(t);
    for (const el of this.domEls) {
      if (!el.place || !el.el) continue;
      if (el.el.style.display === 'none') continue;
      const r = el.el.getBoundingClientRect();
      if (r.width) out.push({ el, box: [(r.left - o.left) * k, (r.top - o.top) * k, (r.right - o.left) * k, (r.bottom - o.top) * k] });
    }
    return out;
  }
  /** Automatic label placement for pins created without `side` (see layout.js). */
  layout() { layoutPins(this); }
  /** n moments worth looking at: evenly spread, each snapped to where something has just finished arriving. */
  keyTimes(n = 9) {
    const D = this.duration, ev = [];
    for (const el of [...this.domEls, ...this.mapEls]) {
      if (typeof el.at === 'number') ev.push(el.at + (el.dur || 0) + 0.15);
      const d = el.drawSpan?.();
      if (d) ev.push(d.at + d.dur * 0.5, d.at + d.dur + 0.1);
    }
    for (const sg of this.camera.segs) ev.push(sg.at + sg.dur);
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * D, b = ((i + 1) / n) * D, mid = (a + b) / 2;
      const inSlot = ev.filter((t) => t >= a + 0.05 && t < b - 0.05).sort((x, y) => Math.abs(x - mid) - Math.abs(y - mid));
      let t = Math.min(D - 0.05, inSlot.length ? inSlot[0] : mid);
      // a frame taken inside a transition shows the cover, not the shot: step past it
      for (const tr of this.domEls) if (typeof tr.cover === 'function' && t > tr.at && t < tr.end + 0.1) t = Math.min(D - 0.05, tr.end + 0.35);
      out.push(+t.toFixed(2));
    }
    return out;
  }
  /**
   * Machine check of the scene (see audit/): text that leaves the frame or collides, pins off-camera,
   * motion and pacing problems… Resolves to { issues, findings, timeline, places }. opts = { deep } adds
   * the checks that need pixels (a few frames are rendered at low resolution).
   */
  audit(opts) { return runAudit(this, opts); }
  warn(msg) { if (!this.warnings.includes(msg)) { this.warnings.push(msg); console.warn('[bamba] ' + msg); } }

  _applyCamera(t) {
    const st = this.camera.state(t);
    // MapLibre's globe grows by 1/cos(lat) as the centre moves away from the equator; cancel that so
    // `zoom` means one globe size everywhere (fades out as the globe flattens into mercator).
    const zoom = st.zoom + this.globeZoomFix(st.center[1], st.zoom);
    // `ahead` pushes the subject off-centre (e.g. a followed head sits low, showing the road in front)
    const [ox, oy] = st.offset || [0, 0];
    const padding = { left: Math.max(0, 2 * ox), right: Math.max(0, -2 * ox), top: Math.max(0, 2 * oy), bottom: Math.max(0, -2 * oy) };
    // the field of view first (a dolly zoom: MapLibre keeps the scale at the centre and moves the camera), and
    // only when it differs, so a scene that never sets it never touches it
    const tr = this._tr();
    if (st.fov !== undefined && Math.abs(st.fov - tr.fov) > 1e-9) this.map.setVerticalFieldOfView(st.fov);
    this.map.jumpTo({ center: st.center, zoom, bearing: st.bearing, pitch: clamp(st.pitch, 0, 85), roll: st.roll || 0, padding });
    return st;
  }
  /**
   * Jump to time t from anywhere: renders it a few times while only the label clock advances, so map
   * labels are fully placed and faded in (use before stills, and before the first frame of a segment).
   */
  async settle(t) {
    const c = this._clock(t);
    for (const back of [0.9, 0.6, 0.3]) await this.seek(t, c - back);
    await this.seek(t);
  }
  /**
   * MapLibre's label clock for time t: t, plus 1.2 s per camera cut before it. A cut's first frame is settled
   * (pre-rolled 0.9 s), and the jump keeps the clock moving forward past the last placement, so the new shot's
   * labels are placed and faded in on the cut instead of fading in after it. Pure function of t.
   */
  _clock(t) { const n = this.camera.cutsBefore(t); return n ? t + 1.2 * n : t; }
  /** Render the scene at time t (seconds). Resolves when every tile and source for that frame is drawn. */
  async seek(t, clock = this._clock(t)) {
    const map = this.map, st = this.stats, now = () => performance.now();
    let m = now();
    const lap = (k) => { const n = now(); st[k] = (st[k] || 0) + n - m; m = n; };
    setNow(100000 + clock * 1000); // MapLibre's clock: drives label fades and collision updates
    this._applyCamera(t);
    if (this._bldg) {
      const v = Math.max(0.001, this._bldg.ease(prog(t, this._bldg.at, this._bldg.dur)));
      if (v !== this._bldgV) { map.setGlobalStateProperty('bldg', v); this._bldgV = v; } // re-buckets every building: only when it moves
    }
    for (const el of this.mapEls) el.update(t, map);
    lap('update');
    const t0 = performance.now();
    for (;;) {
      // Draw, then ask whether that draw had everything: tile and source loads only complete between
      // tasks, so "all loaded" right after a synchronous redraw means the frame is whole.
      // (map.loaded() is unusable here: label fades keep the style "dirty" while the clock is frozen.)
      this._drawing = true; // repaint requests made by the draw itself are not news
      map.redraw();
      this._drawing = false;
      this.stats.redraws++;
      lap('draw');
      if (map.isStyleLoaded() && map.areTilesLoaded()) break;
      if (performance.now() - t0 > 45000) { this.warn(`frame at ${t.toFixed(2)}s: tiles still loading after 45s (network?)`); break; }
      // Wait for the loads WITHOUT drawing: a draw while a GeoJSON source is re-tiling restarts its
      // tiles, so drawing on every event never converges. MapLibre's repaint requests wake us to
      // re-check; draw again only when everything is in (or after 250 ms, in case a draw is needed).
      const w0 = performance.now();
      while (!(map.isStyleLoaded() && map.areTilesLoaded()) && performance.now() - w0 < 250) await new Promise((r) => { this._wake = r; setTimeout(r, 8); });
      lap('wait');
    }
    this.stats.seeks++;
    for (const el of this.mapEls) el.dom?.(t);
    for (const el of this.domEls) el.update(t);
    if (this.cfg.globe) this.overlay.globe(this._tr(), this.camera.state(t));
    this.overlay.horizon(this._tr());
    this.overlay.frame(Math.round(t * this.fps));
    this.overlay.time = t;
    lap('dom');
    await this.overlay.compose();
    lap('compose');
  }
  /** Render time t and POST its raw RGBA pixels to `url` (fast capture path used by the renderer). */
  async frame(t, settle, url, blur = 1, dt = 1 / 30) {
    // the first frame after a camera cut: pre-roll the label clock so the new shot's map labels are already in
    // (otherwise they fade in after the cut, which reads as a glitch)
    if (!settle && this.camera.cutAt(t, dt) !== null) settle = true;
    if (settle) await this.settle(t); else await this.seek(t);
    // motion blur: average `blur` sub-frames spread over 0.4 of a frame (a 144° shutter)
    for (let k = 1; k < blur; k++) { this.overlay.accumulate(k); await this.seek(t + (k / blur) * dt * 0.4); }
    if (blur > 1) this.overlay.accumulate(blur, true);
    const st = this.stats, a = performance.now();
    const px = this.overlay.pixels();
    const b = performance.now();
    const body = new Blob([px]); // a Blob body uploads ~5× faster than a typed array
    let res = null;
    for (let attempt = 0; attempt < 3 && !(res && res.ok); attempt++) res = await fetch(url, { method: 'POST', body }).catch(() => null); // the server only accepts whole frames, so a retry is safe
    if (!res) throw new Error('frame upload failed: connection lost');
    st.pixels = (st.pixels || 0) + b - a;
    st.post = (st.post || 0) + performance.now() - b;
    st.frames = (st.frames || 0) + 1;
    if (!res.ok) throw new Error('frame upload failed: ' + res.status);
  }
}

export { EASE, PALETTE, THEMES, TEXT_IN, TEXT_OUT, ICONS, geo, color };
