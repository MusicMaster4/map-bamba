// Base-map style builder. Every colour is derived from two inputs — background and ink —
// so any background colour yields a coherent map. Data: OpenFreeMap (OpenMapTiles schema).
import { mix, luminance, rgba } from './color.js';

export const THEMES = {
  // The default: near-black canvas, the map is drawn on top of it in soft graphite.
  ink: { bg: '#151515', fg: '#ECE7DD', accent: '#FF5A36', green: '#5F8F6B', blue: '#151515' },
  // Warm light paper.
  paper: { bg: '#F1EDE4', fg: '#1B1A18', accent: '#D8421F', green: '#7FA26E', blue: '#D9E1E2' },
  // Deep navy night.
  night: { bg: '#0B1220', fg: '#DCE6F5', accent: '#FFB627', green: '#3F7F78', blue: '#0B1220' },
  // Blueprint.
  blueprint: { bg: '#0F2A47', fg: '#E6F0FA', accent: '#FFD166', green: '#5FA8A0', blue: '#0F2A47' },
};

/** Accent palette for foreground drawing. Use one accent per scene, plus `paper`/`dim` neutrals. */
export const PALETTE = {
  signal: '#FF5A36', amber: '#FFB627', ice: '#7CC7FF', mint: '#58D6A3', rose: '#FF6F91', violet: '#A893FF',
  paper: '#ECE7DD', dim: '#8C8A85', ukraine: '#F2C94C', black: '#0B0B0B', white: '#FFFFFF',
};

export function resolveTheme(theme, overrides = {}, flags = {}) {
  const base = typeof theme === 'string' ? THEMES[theme] : theme;
  if (!base) throw new Error(`Unknown theme "${theme}". Valid: ${Object.keys(THEMES).join(', ')} or {bg, fg, accent}`);
  const t = { ...THEMES.ink, ...base, ...overrides };
  if (overrides.bg && !overrides.fg && !(typeof theme === 'object' && theme.fg)) t.fg = luminance(t.bg) > 0.4 ? '#1B1A18' : '#ECE7DD';
  if (overrides.bg && !overrides.blue) t.blue = luminance(t.bg) > 0.4 ? mix(t.bg, '#9DB7C4', 0.35) : t.bg;
  const D = (t.dark = luminance(t.bg) < 0.4);
  const k = (p) => mix(t.bg, t.fg, p);
  t.k = k;
  const shade = (c, p) => mix(c, '#000000', p);
  const lift = (c, p) => mix(c, '#FFFFFF', p);

  // Water is the canvas itself on dark themes; land is "drawn" one step lighter.
  t.water = D ? t.bg : t.blue;
  t.land = D ? k(0.09) : t.bg;
  // On a globe the sphere has to read against empty space, so the ocean lifts off the canvas a little.
  if (flags.globe && D) { t.water = k(0.05); t.land = k(0.15); }
  t.ice = D ? mix(t.land, t.fg, 0.07) : lift(t.bg, 0.5); // ice caps a shade lighter than the land
  // Coastline: a crisp edge, plus a soft band of "shallow water" hugging every shore.
  t.shore = D ? mix(t.land, t.fg, 0.13) : mix(t.water, t.fg, 0.22);
  t.shelf = D ? mix(t.water, t.fg, 0.075) : lift(t.water, 0.45);
  t.wood = mix(t.land, t.green, D ? 0.06 : 0.2);
  t.grass = mix(t.land, t.green, D ? 0.06 : 0.18);
  t.park = D ? mix(k(0.1), t.green, 0.1) : mix(t.bg, t.green, 0.28);
  t.sand = mix(t.land, '#C9B38A', D ? 0.05 : 0.18);
  t.building = D ? k(0.14) : mix(t.bg, t.fg, 0.08);
  t.buildingLine = D ? k(0.17) : mix(t.bg, t.fg, 0.16);
  // 3D blocks: tone rises with height, so the skyline reads as a gradient, not a grey mass.
  t.building3d = D ? [k(0.17), k(0.22), k(0.3), k(0.4)] : [lift(t.bg, 0.35), lift(t.bg, 0.5), lift(t.bg, 0.65), lift(t.bg, 0.8)];
  // minor, tertiary, secondary, primary/trunk, motorway
  t.road = D ? [k(0.165), k(0.2), k(0.25), k(0.31), k(0.41)] : [0, 0, 0.02, 0.05, 0.1].map((p) => mix('#FFFFFF', t.fg, p));
  t.roadCase = D ? shade(t.land, 0.4) : k(0.17);
  t.rail = k(D ? 0.19 : 0.24);
  t.border = D ? [k(0.38), k(0.2)] : [k(0.42), k(0.24)]; // country, state
  t.label = D
    ? { country: k(0.58), state: k(0.36), city: k(0.82), town: k(0.6), hood: k(0.38), street: k(0.5), water: k(0.36), poi: k(0.5) }
    : { country: k(0.6), state: k(0.46), city: k(0.86), town: k(0.62), hood: k(0.42), street: k(0.56), water: mix(t.water, t.fg, 0.5), poi: k(0.5) };
  t.halo = t.land;
  // Atmosphere: distance dissolves into the canvas colour (which is also what shows past the
  // far clip), and a soft band of light sits just above the horizon.
  t.sky = D
    ? { sky: t.bg, horizon: k(0.11), fog: t.bg }
    : { sky: mix(t.bg, t.blue, 0.35), horizon: lift(t.bg, 0.6), fog: t.bg };
  // Key light from the upper left (matches the hillshade), slightly warm/cool with the ink.
  t.light = { color: mix('#FFFFFF', t.fg, D ? 0.25 : 0.0), intensity: D ? 0.6 : 0.36 };
  t.relief = D
    ? { shadow: shade(t.bg, 0.55), highlight: mix(t.land, t.fg, 0.32), accent: shade(t.bg, 0.7), lit: mix(t.land, t.fg, 0.5), fill: mix(t.land, t.fg, 0.2) }
    : { shadow: mix(t.bg, t.fg, 0.6), highlight: '#FFFFFF', accent: mix(t.bg, t.fg, 0.45), lit: '#FFFFFF', fill: lift(t.bg, 0.5) };
  return t;
}

const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const exp = (base, ...stops) => ['interpolate', ['exponential', base], ['zoom'], ...stops];
const lin = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops];
/** Value of an exponential(1.5) zoom ramp [z0, v0, z1, v1, …] at zoom z (to derive one ramp from another). */
function widthAt(stops, z, base = 1.5) {
  if (z <= stops[0]) return stops[1];
  for (let i = 2; i < stops.length; i += 2) {
    const z0 = stops[i - 2], z1 = stops[i];
    if (z <= z1) { const p = (base ** (z - z0) - 1) / (base ** (z1 - z0) - 1); return +(stops[i - 1] + (stops[i + 1] - stops[i - 1]) * p).toFixed(3); }
  }
  return stops[stops.length - 1];
}

/**
 * opts: { labels: 'all'|'places'|'none' | {countries, states, cities, hoods, streets, water, pois},
 *         roads, rail, boundaries, landcover, buildings: false|'2d'|'3d', hillshade, terrain, lang, tiles }
 */
export function buildStyle(t, opts = {}, tilesUrl) {
  const o = { labels: 'all', roads: true, rail: true, boundaries: true, landcover: true, buildings: '2d', hillshade: false, lang: 'en', ...opts };
  const D = t.dark;
  const L = typeof o.labels === 'object'
    ? { ...o.labels }
    : o.labels === 'none' || o.labels === false
      ? {}
      : o.labels === 'places'
        ? { countries: true, cities: true, water: true }
        : { countries: true, states: true, cities: true, hoods: true, streets: true, water: true, pois: o.labels === 'pois' };
  const name = ['coalesce', ['get', `name:${o.lang}`], ['get', 'name:latin'], ['get', 'name']];
  const F = { reg: ['Bamba Sans'], med: ['Bamba Sans Medium'], cond: ['Bamba Condensed'], ital: ['Bamba Serif Italic'] };
  const halo = { 'text-halo-color': t.halo, 'text-halo-width': 1.4, 'text-halo-blur': 0.8 };
  const layers = [];
  const add = (l) => layers.push({ source: 'omt', ...l });
  const notTunnel = ['!=', ['get', 'brunnel'], 'tunnel'];

  layers.push({ id: 'background', type: 'background', paint: { 'background-color': t.land } });

  if (o.landcover) {
    add({ id: 'landcover-ice', type: 'fill', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'ice'], paint: { 'fill-color': t.ice, 'fill-opacity': 0.7, 'fill-antialias': false } });
    add({ id: 'landcover-wood', type: 'fill', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': t.wood, 'fill-opacity': lin(4, 0.4, 10, 0.85), 'fill-antialias': false } });
    add({ id: 'landcover-grass', type: 'fill', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'wetland']]], paint: { 'fill-color': t.grass, 'fill-opacity': lin(4, 0.5, 10, 0.85), 'fill-antialias': false } });
    add({ id: 'landcover-sand', type: 'fill', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'sand'], paint: { 'fill-color': t.sand, 'fill-antialias': false } });
    // city parks are the one green that should read clearly at street level
    // (reserves and national parks can be huge: they stay a faint tint)
    const reserve = (v) => ['match', ['get', 'class'], ['national_park', 'nature_reserve', 'protected_area'], +(v * 0.25).toFixed(3), v];
    add({ id: 'park', type: 'fill', 'source-layer': 'park', paint: { 'fill-color': t.park, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, reserve(0.2), 12, reserve(0.55), 14, reserve(0.85)], 'fill-antialias': false } });
    add({ id: 'landuse-green', type: 'fill', 'source-layer': 'landuse', minzoom: 11, filter: ['in', ['get', 'class'], ['literal', ['cemetery', 'pitch', 'stadium', 'playground', 'garden']]], paint: { 'fill-color': t.park, 'fill-opacity': lin(11, 0, 13, 0.8), 'fill-antialias': false } });
  }
  if (o.hillshade) {
    const h = typeof o.hillshade === 'number' ? o.hillshade : 0.5;
    // On flat maps relief is texture: strongest at regional scale, gone by street level where the
    // elevation data is coarser than the map. With terrain on, the relief *is* the picture.
    const ex = o.terrain
      ? lin(3, h * 0.6, 8, h * 0.75, 12, h * 0.8, 15, h * 0.6)
      : typeof o.hillshade === 'number'
        ? lin(3, h * 0.8, 6, h, 10, h, 13, h * 0.5, 15, h * 0.2)
        : lin(2, h * 0.7, 5, h * 0.9, 9, h * 0.8, 11, h * 0.6, 13, h * 0.3, 15, h * 0.1);
    const R = t.relief;
    layers.push({
      id: 'hillshade', type: 'hillshade', source: 'dem',
      paint: o.terrain
        // sculpted: a low key light from the upper left plus a soft fill from the west
        ? { 'hillshade-method': 'multidirectional', 'hillshade-exaggeration': ex,
          'hillshade-illumination-direction': [315, 250], 'hillshade-illumination-altitude': [32, 55],
          'hillshade-highlight-color': [R.lit, R.fill], 'hillshade-shadow-color': [R.shadow, 'rgba(0,0,0,0)'] }
        // slope-weighted: mountains read, plains stay clean
        : { 'hillshade-method': 'combined', 'hillshade-exaggeration': ex,
          'hillshade-illumination-direction': 315, 'hillshade-illumination-altitude': 40,
          'hillshade-shadow-color': R.shadow, 'hillshade-highlight-color': R.highlight, 'hillshade-accent-color': R.accent },
    });
  }
  layers.push({ id: '@low', type: 'background', layout: { visibility: 'none' }, paint: {} });

  const water = ['!=', ['get', 'brunnel'], 'tunnel'];
  add({ id: 'water', type: 'fill', 'source-layer': 'water', filter: water, paint: { 'fill-color': t.water } });
  // shallow-water band: a soft line pushed inside every water polygon (kept within the tile buffer)
  add({ id: 'water-shelf', type: 'line', 'source-layer': 'water', filter: water, layout: { 'line-join': 'round' },
    paint: { 'line-color': t.shelf, 'line-width': lin(0, 6, 16, 8), 'line-offset': lin(0, 3, 16, 4), 'line-blur': lin(0, 6, 16, 8) } });
  add({ id: 'water-shore', type: 'line', 'source-layer': 'water', filter: water, layout: { 'line-join': 'round' }, paint: { 'line-color': t.shore, 'line-width': lin(0, 0.5, 6, 0.7, 12, 0.9, 16, 1.2), 'line-opacity': D ? 0.8 : 0.55 } });
  add({ id: 'waterway', type: 'line', 'source-layer': 'waterway', filter: notTunnel, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': D ? t.shore : mix(t.water, t.fg, 0.08), 'line-opacity': D ? 0.55 : 1, 'line-width': exp(1.4, 6, 0.4, 12, 1.2, 16, 4) } });

  if (o.roads) {
    add({ id: 'aeroway', type: 'line', 'source-layer': 'aeroway', minzoom: 10, filter: ['in', ['get', 'class'], ['literal', ['runway', 'taxiway']]], paint: { 'line-color': t.road[1], 'line-opacity': 0.8, 'line-width': exp(1.5, 10, ['match', ['get', 'class'], 'runway', 2, 0.5], 14, ['match', ['get', 'class'], 'runway', 16, 4], 18, ['match', ['get', 'class'], 'runway', 80, 20]) } });
    const cls = (...c) => ['in', ['get', 'class'], ['literal', c]];
    // road widths by class (px), shared by the roads and their casing
    const W = {
      minor: [12, 0.3, 14, 1.3, 16, 4, 18, 11],
      tertiary: [10, 0.3, 14, 2.2, 16, 6, 18, 14],
      secondary: [8, 0.3, 14, 2.8, 16, 7, 18, 16],
      primary: [6, 0.35, 10, 1.1, 14, 3.4, 16, 8, 18, 18],
      motorway: [5, 0.4, 10, 1.6, 14, 4.2, 16, 9, 18, 20],
    };
    const roadLayer = (id, filter, color, width, extra = {}) => {
      add({ id, type: 'line', 'source-layer': 'transportation', filter, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...extra.paint }, ...(extra.minzoom ? { minzoom: extra.minzoom } : {}) });
    };
    roadLayer('road-tunnel', ['all', ['==', ['get', 'brunnel'], 'tunnel'], cls('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor')], t.road[0], exp(1.5, 10, 0.4, 14, 2, 18, 12), { paint: { 'line-opacity': 0.5, 'line-dasharray': [2, 1.5] } });
    roadLayer('road-path', ['all', notTunnel, cls('path', 'track')], t.road[0], exp(1.5, 14, 0.5, 18, 2.5), { minzoom: 14, paint: { 'line-dasharray': [1.5, 1.5], 'line-opacity': 0.7 } });
    // one casing pass under the main roads and every bridge: separates the hierarchy from the
    // ground and lifts bridges off the water
    const caseW = (z, pad) => ['match', ['get', 'class'], 'motorway', widthAt(W.motorway, z) + pad, ['trunk', 'primary'], widthAt(W.primary, z) + pad,
      'secondary', widthAt(W.secondary, z) + pad, 'tertiary', widthAt(W.tertiary, z) + pad, widthAt(W.minor, z) + pad];
    add({ id: 'road-case', type: 'line', 'source-layer': 'transportation', minzoom: 11,
      filter: ['all', notTunnel, ['any', cls('motorway', 'trunk', 'primary', 'secondary'), ['all', ['==', ['get', 'brunnel'], 'bridge'], cls('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor')]]],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': t.roadCase, 'line-opacity': lin(11, 0, 12.5, 1), 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 11, caseW(11, 1), 14, caseW(14, 2.2), 16, caseW(16, 3.5), 18, caseW(18, 5)] } });
    roadLayer('road-minor', ['all', notTunnel, cls('minor', 'service')], t.road[0], exp(1.5, ...W.minor), { minzoom: 12 });
    roadLayer('road-tertiary', ['all', notTunnel, cls('tertiary')], t.road[1], exp(1.5, ...W.tertiary), { minzoom: 10 });
    roadLayer('road-secondary', ['all', notTunnel, cls('secondary')], t.road[2], exp(1.5, ...W.secondary), { minzoom: 8 });
    roadLayer('road-primary', ['all', notTunnel, cls('primary', 'trunk')], t.road[3], exp(1.5, ...W.primary), { minzoom: 6 });
    roadLayer('road-motorway', ['all', notTunnel, cls('motorway')], t.road[4], exp(1.5, ...W.motorway), { minzoom: 5 });
  }
  if (o.rail) {
    add({ id: 'rail', type: 'line', 'source-layer': 'transportation', minzoom: 9, filter: ['all', ['in', ['get', 'class'], ['literal', ['rail', 'transit']]], notTunnel], paint: { 'line-color': t.rail, 'line-opacity': lin(9, 0.5, 13, 1), 'line-width': exp(1.4, 9, 0.4, 14, 1, 18, 3), 'line-dasharray': [3, 2] } });
  }
  layers.push({ id: '@mid', type: 'background', layout: { visibility: 'none' }, paint: {} });

  if (o.buildings) {
    add({ id: 'building', type: 'fill', 'source-layer': 'building', minzoom: 13, paint: { 'fill-color': t.building, 'fill-outline-color': t.buildingLine, 'fill-opacity': o.buildings === '3d' ? lin(13, 0.5, 14.5, 0) : lin(13, 0.4, 15, 1) } });
    if (o.buildings === '3d') {
      // footprints nudged away from the light read as contact shadows and seat the blocks on the ground
      add({ id: 'building-shadow', type: 'fill', 'source-layer': 'building', minzoom: 13.5, filter: ['!=', ['get', 'hide_3d'], true],
        paint: { 'fill-color': D ? '#000000' : mix(t.bg, t.fg, 0.5), 'fill-opacity': lin(13.5, 0, 15, D ? 0.5 : 0.22), 'fill-antialias': false, 'fill-translate-anchor': 'viewport',
          'fill-translate': ['interpolate', ['exponential', 2], ['zoom'], 14, ['literal', [1.2, 1.6]], 18, ['literal', [19, 26]]] } });
      const b = t.building3d, hgt = ['coalesce', ['get', 'render_height'], 6];
      add({
        id: 'building-3d', type: 'fill-extrusion', 'source-layer': 'building', minzoom: 13.5,
        filter: ['!=', ['get', 'hide_3d'], true],
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], hgt, 0, b[0], 20, b[1], 70, b[2], 220, b[3]], 'fill-extrusion-opacity': lin(13.5, 0, 14.4, 0.94), // fades in: zoom-13 tiles only carry merged block outlines
          'fill-extrusion-vertical-gradient': true,
          'fill-extrusion-height': ['*', hgt, ['coalesce', ['global-state', 'bldg'], 1]],
          'fill-extrusion-base': ['*', ['coalesce', ['get', 'render_min_height'], 0], ['coalesce', ['global-state', 'bldg'], 1]],
        },
      });
    }
  }
  if (o.boundaries) {
    const land = ['!=', ['get', 'maritime'], 1];
    add({ id: 'boundary-state', type: 'line', 'source-layer': 'boundary', minzoom: 3, filter: ['all', ['==', ['get', 'admin_level'], 4], land], layout: { 'line-join': 'round' }, paint: { 'line-color': t.border[1], 'line-opacity': lin(3, 0.6, 6, 1), 'line-width': lin(3, 0.4, 8, 0.9, 12, 1.3), 'line-dasharray': [3, 2] } });
    add({ id: 'boundary-country', type: 'line', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], land, ['!=', ['get', 'disputed'], 1]], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': t.border[0], 'line-width': lin(0, 0.4, 4, 0.75, 8, 1.3, 12, 2) } });
    add({ id: 'boundary-disputed', type: 'line', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], land, ['==', ['get', 'disputed'], 1]], paint: { 'line-color': t.border[0], 'line-width': lin(0, 0.4, 4, 0.75, 8, 1.3), 'line-dasharray': [2, 2] } });
  }
  layers.push({ id: '@top', type: 'background', layout: { visibility: 'none' }, paint: {} });

  // ---- labels: few, quiet, clearly ranked -------------------------------------------
  const sym = (id, sl, filter, layout, paint, extra = {}) => add({ id, type: 'symbol', 'source-layer': sl, filter, layout: { 'text-field': name, 'text-padding': 4, ...layout }, paint: { ...halo, ...paint }, ...extra });
  const rankUpTo = (...stops) => ['<=', ['coalesce', ['get', 'rank'], 99], ['step', ['zoom'], ...stops]];
  if (L.water) {
    // oceans always; seas only once the camera is close enough for them to be the setting
    sym('label-ocean', 'water_name', ['any', ['==', ['get', 'class'], 'ocean'], ['all', ['==', ['get', 'class'], 'sea'], ['>=', ['zoom'], 3]]], { 'text-font': F.ital, 'text-size': lin(1, 12, 5, 17), 'text-letter-spacing': 0.14, 'text-max-width': 6, 'text-line-height': 1.2 }, { 'text-color': t.label.water, 'text-halo-width': 0 });
    sym('label-lake', 'water_name', ['all', ['!', ['in', ['get', 'class'], ['literal', ['ocean', 'sea']]]], ['==', ['geometry-type'], 'Point']], { 'text-font': F.ital, 'text-size': lin(6, 11, 12, 14), 'text-letter-spacing': 0.06, 'text-max-width': 6 }, { 'text-color': t.label.water, 'text-halo-width': 0 }, { minzoom: 6, maxzoom: 14 }); // past z14 every pond and fountain is named
    sym('label-waterway', 'waterway', ['==', ['geometry-type'], 'LineString'], { 'text-font': F.ital, 'text-size': 12.5, 'symbol-placement': 'line', 'symbol-spacing': 600, 'text-letter-spacing': 0.08 }, { 'text-color': t.label.water }, { minzoom: 12 });
  }
  if (L.streets) {
    sym('label-street', 'transportation_name', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']]],
      { 'text-font': F.reg, 'symbol-placement': 'line', 'text-size': lin(13.5, 10, 16, 12, 18, 14), 'symbol-spacing': 520, 'text-letter-spacing': 0.03, 'text-max-angle': 25, 'text-padding': 14,
        'symbol-sort-key': ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 0, 'secondary', 1, 'tertiary', 2, 3] },
      { 'text-color': t.label.street }, { minzoom: 13.5 });
  }
  if (L.pois) {
    sym('label-poi', 'poi', ['<=', ['get', 'rank'], 14], { 'text-font': F.reg, 'text-size': 11.5, 'text-max-width': 7, 'text-padding': 12, 'text-anchor': 'top', 'text-offset': [0, 0.5] }, { 'text-color': t.label.poi }, { minzoom: 15 });
    add({ id: 'poi-dot', type: 'circle', 'source-layer': 'poi', minzoom: 15, filter: ['<=', ['get', 'rank'], 14], paint: { 'circle-radius': 2.2, 'circle-color': t.label.poi, 'circle-opacity': 0.8 } });
  }
  if (L.hoods) {
    sym('label-hood', 'place', ['in', ['get', 'class'], ['literal', ['suburb', 'quarter', 'neighbourhood']]],
      { 'text-font': F.cond, 'text-size': lin(12, 10, 15, 13), 'text-transform': 'uppercase', 'text-letter-spacing': 0.16, 'text-max-width': 7, 'text-padding': 24,
        'symbol-sort-key': ['match', ['get', 'class'], 'suburb', 0, 'quarter', 1, 2] },
      { 'text-color': t.label.hood }, { minzoom: 12 });
  }
  if (L.cities) {
    sym('label-village', 'place', ['in', ['get', 'class'], ['literal', ['village', 'hamlet']]], { 'text-font': F.reg, 'text-size': lin(12, 10.5, 15, 12.5), 'text-max-width': 7, 'text-padding': 14 }, { 'text-color': t.label.hood }, { minzoom: 12 });
    sym('label-town', 'place', ['==', ['get', 'class'], 'town'], { 'text-font': F.reg, 'text-size': lin(8, 11, 12, 14), 'text-max-width': 7, 'text-padding': 12 }, { 'text-color': t.label.town }, { minzoom: 8.5 });
    sym('label-city', 'place', ['all', ['==', ['get', 'class'], 'city'], rankUpTo(2, 4, 3, 5, 4, 6, 6, 7, 99)],
      { 'text-font': F.med, 'text-size': ['interpolate', ['linear'], ['zoom'], 3, ['step', ['get', 'rank'], 13, 3, 11.5, 6, 10.5], 8, ['step', ['get', 'rank'], 18, 3, 15.5, 6, 13.5], 13, 21], 'text-max-width': 7, 'symbol-sort-key': ['get', 'rank'], 'text-padding': 10 },
      { 'text-color': t.label.city }, { minzoom: 3, maxzoom: 14.5 });
  }
  if (L.states) {
    sym('label-state', 'place', ['in', ['get', 'class'], ['literal', ['state', 'province']]], { 'text-font': F.cond, 'text-size': lin(5, 10, 8, 12), 'text-transform': 'uppercase', 'text-letter-spacing': 0.2, 'text-max-width': 6, 'text-padding': 18 }, { 'text-color': t.label.state }, { minzoom: 5, maxzoom: 9.5 });
  }
  if (L.countries) {
    sym('label-country', 'place', ['all', ['==', ['get', 'class'], 'country'], rankUpTo(1, 3, 2, 4, 3, 5, 99)],
      { 'text-font': F.cond, 'text-size': ['interpolate', ['linear'], ['zoom'], 1, ['step', ['get', 'rank'], 11.5, 2, 10.5, 4, 9.5], 5, ['step', ['get', 'rank'], 18, 2, 15, 4, 12.5]], 'text-transform': 'uppercase', 'text-letter-spacing': 0.24, 'text-max-width': 6.5, 'symbol-sort-key': ['get', 'rank'], 'text-padding': 12 },
      { 'text-color': t.label.country }, { minzoom: 1, maxzoom: 7.5 });
  }

  const style = {
    version: 8,
    name: 'bamba',
    transition: { duration: 0, delay: 0 },
    glyphs: '/bamba/assets/glyphs/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', tiles: [tilesUrl], minzoom: 0, maxzoom: 14, attribution: '© OpenStreetMap' },
      dem: { type: 'raster-dem', tiles: [DEM_TILES], tileSize: 256, maxzoom: 13, encoding: 'terrarium' },
    },
    layers,
    sky: {
      'sky-color': t.sky.sky, 'horizon-color': t.sky.horizon, 'fog-color': t.sky.fog,
      'fog-ground-blend': 0.3, 'horizon-fog-blend': 0.5, 'sky-horizon-blend': 0.8, 'atmosphere-blend': 0,
    },
    light: { anchor: 'viewport', color: t.light.color, intensity: t.light.intensity, position: [1.2, 325, 40] },
  };
  return style;
}
export { rgba };
