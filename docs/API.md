# map-bamba API reference

For scene files (`.js`). Most videos need only a brief — see `AGENTS.md`. Print one section with
`node bin/bamba.js help <topic>`: `camera` · `line` · `area` · `thrust` · `points` · `density` · `pins` · `annotations` ·
`lettering` · `text` · `locator` · `look` · `checks` · `data` · `config` · `ease` · `design`.

## Scene basics

```js
export const config = { duration: 20, buildings: '3d', lang: 'pt', locale: 'pt-BR' };   // optional

export default async (s) => {
  const route = await s.route(['Praça de Boa Viagem, Recife', 'Praça de Casa Forte, Recife']);
  s.camera.set({ fit: route, padding: 170 });
  const line = s.line(route, { width: 6, glow: 0.8 });
  line.draw({ at: 5, dur: 10 });
  s.camera.follow(line, { zoom: 15.5, pitch: 58, bearing: 'auto' });
  s.caption('De Boa Viagem a Casa Forte', { at: 0.5, end: 5 });
  s.counter({ follow: line, to: route.km, unit: 'km', decimals: 1, at: 5, pos: 'br' });
};
```

- Coordinates are always `[lng, lat]`. Sizes are px at 1920×1080.
- Everything is declared up front. Every element takes `at` (seconds, when it appears), `dur` (how
  long its entrance takes), `end` (when it starts leaving), `outDur`, `ease`. Screen and pinned
  elements also take `color`.
- Colours: `s.c.signal amber ice mint rose violet` (accents), `s.c.paper dim` (neutrals),
  `s.c.accent fg bg` (theme), `s.c.mix(a, b, 0.5)`, `s.c.alpha(c, 0.4)`.
- `s.configure({ … })` sets config from inside the function (call it first).
  `await s.recipe({ recipe: 'route', … })` runs a recipe and returns its parts (`{ line, route }`…) so you can add to it.

## Config

| key | default | notes |
|---|---|---|
| `duration`, `fps`, `size` | `20`, `30`, `[1920, 1080]` | `size: [1080, 1920]` for vertical |
| `theme` | `'ink'` | `ink` (#151515) · `paper` (light) · `night` (navy) · `blueprint`, or `{ bg, fg, accent }` |
| `bg`, `fg`, `accent` | — | override one colour; the whole map palette is re-derived from `bg` |
| `labels` | `'all'` | `'all'` · `'places'` · `'none'` · `{ countries, states, cities, hoods, streets, water, pois }` (only listed keys are on) |
| `buildings` | `'2d'` | `'3d'` = extruded 2.5D city with contact shadows (use with `pitch`) · `false` |
| `terrain` | `false` | `1.4` = real 3D relief, exaggerated 1.4× (use with `pitch`) |
| `hillshade` | `true` | relief shading; number = strength · `false`. Fades out by street level on flat maps; with `terrain` it stays on and is lit from two directions |
| `globe` | `false` | spherical Earth (zoom ≲ 5 shows the ball). `graticule: true` adds lat/lng lines |
| `roads`, `rail`, `boundaries`, `landcover` | `true` | switch map layers off for calmer maps |
| `lang`, `locale` | `'en'`, `'en-US'` | map label language · number/date formatting |
| `credit` | `true` | text added before "© OpenStreetMap" (e.g. `'Data: USGS'`); `false` hides it |
| `fade` | — | `{ in: 0.5, out: 0.6 }` fades the video from / to the background colour |
| `post` | `{ vignette: 0.3, grain: 0.022, bloom: 0.2 }` | `bloom` = two-octave glow that only thin bright strokes and points pass, not large fills (dark themes); `grainMotion: true` = animated grain; `haze: 1` = horizon haze on steep pitches without terrain (`0` = off). Optional finishing passes, all off by default: `tiltShift`, `grade`, `letterbox`, `halation` (see *Look*). Unknown keys throw |
| `scrim`, `margin` | `true`, `72` | soft gradient behind edge text · safe margin |

Map labels exist only in their zoom range: countries ≤ 7 · states 5–9 · cities 3–14 · towns 8.5+ ·
hoods and villages 12+ · streets 13.5+ · lakes 6–14. When zoomed out, only the larger countries and
cities are named (the rest appear as you zoom in), and seas are named from zoom 3.

## Data

All async and cached on disk after the first run.

```js
await s.geocode('Marco Zero, Recife')            // → [lng, lat] (+ .name, .bbox). Array in → array out
await s.place('Le Marais, Paris')                // → { name, center, bbox, geojson }: real outline of a country/state/city/district/park/building
await s.route([a, b, …], { profile: 'car' })     // 'car' | 'bike' | 'foot'; 2+ points or addresses (long multi-stop routes are fine)
                                                 // → LineString Feature: route.geometry.coordinates, route.km, route.minutes, route.stops ([lng,lat] per input)
await s.pois({ tags: 'amenity=cafe', within: place })                              // real establishments → [{ lng, lat, name, tags }]
await s.pois({ tags: ['amenity=bar', 'amenity=pub'], around: [lng, lat], radius: 800 })
await s.countries('BR', 'AR')                    // Natural Earth outlines → Feature[] (props: name, name_pt, iso2, iso3, continent, pop)
await s.load('https://…/data.geojson')           // any JSON/GeoJSON/CSV; or './data/file.json' next to the scene
s.arc(a, b)                                      // great-circle path (flights, shipping)
s.geo.spline([[lng, lat], …])                    // smooth curve through hand-placed waypoints
```

OSM tags for `pois`: `amenity=restaurant|cafe|bar|pharmacy|school|hospital`, `shop=bakery|supermarket`,
`tourism=museum|hotel|attraction`, `railway=station`, `leisure=park`…
`s.geo`: `haversine(a,b)` km · `bbox(g)` · `centroid(g)` · `area(g)` km² · `inside(pt, g)` · `circle(center, km)` · `bearing(a,b)`.

## Camera

```js
s.camera.set({ center: [lng, lat], zoom: 12, pitch: 0, bearing: 0 })   // start view
s.camera.set({ fit: geometryOrBbox, padding: 160 })                    // …or frame something (padding px or {top,bottom,left,right}); `fit` works in camera.to as well
s.camera.to({ center, zoom, pitch, bearing }, { at: 2, dur: 4 })       // fly there (zooms out and back in when far)
s.camera.to({ zoom: '+0.5', bearing: '+30' }, { at: 8, dur: 6 })       // strings = relative to wherever it is
s.camera.follow(line, { zoom: 15.5, pitch: 58, bearing: 'auto' })      // ride the head of a drawing line
s.camera.orbit({ at: 0, dur: 20, by: 90 })                             // rotate around the centre
s.camera.drift({ at: 0, dur: 20, zoom: '+0.15' })                      // slow push so a held shot stays alive
s.camera.path([viewA, viewB, viewC], { at: 2, dur: 12 })               // one continuous move through several views, no stops
s.camera.track(line, { pitch: 40 })                                    // pull back as the line grows, keeping all of it framed
s.camera.crane({ center }, { at: 1, dur: 6 })                          // descend from top-down, tilt up into 2.5D, swing round
s.camera.breathe()                                                     // tiny seeded hand-held wander (whole video by default)
```

Zoom: 1–3 world · 4–6 country · 8–10 region · 11–13 city · 14–16 streets · 17+ buildings.
`pitch` 0 = top-down, 55–65 = cinematic 2.5D (needs `buildings: '3d'` or `terrain`). Moves on
different properties overlap freely (orbit + zoom); a move that starts while another is still
running takes over smoothly (relative values — `'+6'`, `orbit`, `drift` — add on top of it). Default ease is `glide`. Changes of speed between consecutive moves
are spread over ±0.5 s (`s.camera.smooth(0.5)`; `0` = raw; a move with `dur: 0` is a hard cut).
`offset: [x, y]` (any view) places the subject off-centre in fractions of the frame: `[-0.17, 0]` = left third.
`to`: a fly that zooms out tilts toward top-down mid-air and back (`dip: 0` keeps the pitch);
over 4+ zoom levels the tilt comes in the second part of a zoom-in.
`follow` runs for the line's draw time, keeps any property you don't pass, and holds the last
position until the next `camera.to`. The camera path and heading are smoothed without lag (it turns
before the road does; `lag: 0.45` s). `ahead` = lead room in the direction of travel (fraction of the
frame height; default 0.13 with `bearing: 'auto'`, where the head sits below centre). `pullBack: 0.6`
zooms out up to 0.6 levels while the head moves fast.
`path(keys, o)`: keys are views (relative values chain). Time follows on-screen distance; `linger: 0.5`
slows while passing each key, `smooth: 0.35` rounds the corners (intermediate keys are passed near, not exactly).
`track(lines, o)`: `padding: 160`, `maxZoom: 15` (how close it starts), `lead: 0.5` s (framing anticipates growth), `pitch`, `bearing`.
`crane(view, o)`: view defaults `{ zoom: '+1.6', pitch: 60, bearing: '+35' }`, `dur: 5`; zoom lands at 80 %, the tilt starts at 30 %.
`breathe({ at, dur, amount: 1, seed: 1 })`: ±7 px, ±0.25°, ±0.01 zoom — use under holds instead of a frozen frame.
`fit` ignores pitch: when tilted, pass `center` + `zoom`, or add `zoomOffset: 0.5`.

## Camera craft · roll, banking, dolly zoom, shake, cuts

```js
s.camera.set({ center, zoom, pitch: 60, roll: 0, fov: 36.87 })           // roll and fov are view keys like bearing/pitch
s.camera.to({ roll: 8 }, { at: 3, dur: 2 })                              // relative strings work: { roll: '+4' }, { fov: '-10' }
s.camera.follow(line, { bearing: 'auto', pitch: 60, bank: 0.6 })         // roll into the turns of the line
s.camera.path([viewA, viewB], { bank: 0.5 })                             // roll into the path's turns of bearing
s.camera.dolly({ at: 10, dur: 6, fov: 15, ease: 'inOutSine' })           // "vertigo": subject keeps its size, background rushes
s.camera.shake({ at: 2, dur: 0.9, strength: 1, freq: 5, seed: 1, decay: 2.5 })  // an impact, once per film
s.camera.cut({ center, zoom: 13, pitch: 64 }, { at: 10.6 })              // hard cut to a new shot
```

`roll` (degrees, ±60): turns the image about the centre point; > 0 = counter-clockwise (the horizon rises on
the right, as in a right bank). Default 0. The horizon haze turns with it.
`fov` (degrees, 5–100): vertical field of view; default 36.87 (MapLibre's). Changing it is a dolly zoom: the
scale at the centre stays (the camera moves to compensate), so narrower = telephoto (background looms, horizon
leaves the frame), wider = the background falls away. Needs pitch to show: `bamba check` warns when a dolly runs
below 35°. `fit` is always computed at the default fov; on a globe a non-default fov changes the size of the
planet's disc (camera nearer or farther). `scene.project` (with `alt` too), labels, globe occlusion and the haze
all follow the real fov. Put the fov back (`dolly({ fov: 36.87 })`) if later shots should look normal.
`bank` on `follow` (0..1, `true` = 0.5): roll ∝ how fast the smoothed heading turns (14°·tanh(bank·rate/20°/s)),
low-passed over `lag`, read 0.3·lag ahead so it rolls in just before the turn, level at both ends. A line
crossing the screen slowly turns slowly: banking shows most on a close, fast follow (a road at zoom 14–16).
`bank` on `path`: same, from the path's rate of change of bearing. Off by default everywhere.
`shake`: damped swings starting from zero displacement (a kick, never a jump), mostly along one seeded,
near-vertical direction, plus a smaller cross swing and ≈0.3° of roll; ≈14 px at the first swing for
`strength: 1` at 1080p; tapers to exactly zero at `at + dur`. Added after smoothing (never filtered).
`freq` ≤ 7 Hz reads as a hit at 30 fps (2–3 strong swings); above fps/3 it warns (reads as jitter).
`cut(view, { at })`: a complete new shot — keys not given keep their value at the cut, roll resets to 0, and
every move that started before the cut ends there (follow/track/path included). Start the next move at the
cut so the new shot is already moving: `cut(…, { at })` then `drift`/`dolly`/`breathe`/`follow(…, { at, blend: 0 })`.
The first frame after a cut is pre-rolled (labels are already placed on it, no fade-in after the cut).

`camera.state(t)` now also returns `roll` and `fov`. Segments: `type: 'to'` with `label: 'cut'` (`cut: true`,
`dur: 0`) or `label: 'dolly'`; `type: 'shake'` (`label: 'shake'`, additive like `breathe`).

## Line · arcs

```js
const line = s.line(geom, { color, width: 5, glow: 0.8 })   // geom: coords | Feature | route | arc
line.draw({ at: 2, dur: 8 })          // draws itself (ease 'inOutSine'; ease: 'linear' = constant speed). The fresh stretch runs hot and cools.
                                      // line.draw({ to: 0.5 }) then again later to continue. Without draw() the line fades in at `at`.
line.erase({ at: 14, dur: 2 })        // tail chases head
line.flow({ at: 6, count: 4, dur: 3 })   // pulses of light running along the drawn line (traffic, shipping, a pipeline)
line.timeAt([lng, lat])               // WHEN the drawing head reaches a place (or a 0..1 fraction) → `at` for pins along a route
line.kmAt([lng, lat])                 // distance from the start to that place · line.km total
line.progress(t)                      // fraction drawn at time t, 0..1 · line.headAt(t) → [lng, lat]
```

Options: `dash: [2, 2]` ([on, off] in line widths) · `glow` 0–1 · `core: false` (no light filament) ·
`head: false` (no tip light) · `heat: 0` (no hot tip; 0–1) · `casing` · `opacity` · `slot`.
- `color: [s.c.ice, s.c.violet, s.c.rose]` spreads colours along the path (start → end); or `(f) => colour`, f = 0..1.
- `trail: 1.5`: a comet — the path fades out behind the head over 1.5 s of travel and is gone after the draw;
  `trail: { dur: 1.5, keep: 0.2 }` leaves the path at 20 %.
- `flow` options: `count` (pulses on the line) · `dur` (s for one to cross it) · `length: 0.5` (of the gap) ·
  `color` · `reverse` · `dim: 0.45` (the path steps back while light flows) · `end`.
- Colour gradients, `trail` and `flow` need one continuous path (not a multi-part geometry).

`slot` places map elements in the layer stack: `'low'` (under water & roads — default for areas) ·
`'mid'` (over roads) · `'top'` (under labels — default for lines/points) · `'over'`.

```js
s.arcs([[from, to], …] | [{ from, to, …data }], {   // many origin → destination flows, staggered
  at: 1, stagger: 0.12, dur: 1.6,                   // at / dur may be (d, i) => seconds
  width: (d) => 0.8 + d.v * 0.3, color, opacity,    // numbers or (d, i) => value
  curve: 0.22,                                      // bow to the left of travel (0 = straight) · 'great' = great circle (globe default)
  trail: { dur: 1.2, keep: 0.25 }, glow: 0.7, ends: true,   // ends: dot at each origin, ring pops where an arc lands
})
```

## Area · choropleth · ripple

```js
s.area(geom, { color, fill: 0.3, stroke: true, strokeWidth: 1.6, hatch: true, glow: 0.7, at, end })
  .frames([{ at: 2, data: geojsonA }, { at: 2.1, data: geojsonB }, …])    // time-varying shape (front lines, floods, growth)
area.flash({ at: 7 })                 // a brief flare to point at an area already on screen ({ at, dur: 1.4, strength: 1 })
```

By default the outline traces itself with a hot pen and the fill follows, lifting briefly as it lands (`in: 'draw'`);
`in: 'fade'` just fades. `hatch: { spacing, width, opacity }` for a diagonal pattern; `dash` for a dashed outline.
On dark themes the area is lit softly from its edge inward (`inner: 0`–`1`, `inner: false` to switch off; off by default with `frames`).

```js
s.choropleth(features, {              // Feature[] | FeatureCollection | await s.countries(...)
  value: 'pop',                       // property name or (feature, i) => number
  colors: [low, high],                // 2+ colours; default: dim accent → accent
  scale: 'log', domain: [min, max],   // 'linear' (default) | 'sqrt' | 'log'
  at: 1, stagger: 0.06, order: 'west',   // reveal order: west east north south value none, or (a, b) => n
})                                    // each region lands with a flare on its edge; seams in the background colour
s.ripple([lng, lat], { radius: 600, at: 1, count: 3, every: 0.8, dur: 2.4, rings: [200, 400, 600] })
                                      // waves to a real radius in km; rings (km list, n, or true) light up as the first wave passes
```

## Thrust · daylight

```js
const t = s.thrust(path, { at: 2, dur: 3, width: 60 })   // path: [[lng, lat], …] (2+ points) | a line | a LineString Feature
t.timeAt([lng, lat])                  // WHEN the tip reaches a place (or a 0..1 fraction) → `at` for the pin at its target
t.headAt(t) · t.progress(t) · t.km    // tip position, fraction grown (camera.follow / track and routebar accept a thrust)
```

The broad arrow of campaign, migration and storm maps: a body that swells from a thin tail to the shoulders,
then a clean arrowhead, bending along the path. It *advances* (tail fixed, arrowhead whole from the first
frame; a short arrow is a small arrow) with a confident start and a long soft arrival, and the head swells a
touch as it lands. Flat fill in the accent with a hairline edge a little brighter (darker on light themes),
fading softly towards the tail. Several arrows with a stagger make a pincer or a fan.

Options: `width` — full width at the barbs, in **km** (map-anchored: it scales with zoom like the land
under it; default 9 % of the path length) · `taper: 0.35` — tail width as a fraction of the body (`0` = a
point, `> 1` = a broad base) · `head: 1` — arrowhead size · `fill: 0.85` · `gradient: 0.45` — how much
fainter the tail is (`0` = flat) · `stroke` — `true` (default) · a colour · `false` · `glow` 0–1 (off) ·
`settle: true` — the head's swell on arrival (`false`, or the amount, e.g. `0.04`) · `smooth` — round the
path through its points (default when it has ≤ 12 points) · `opacity` · `slot: 'top'` (under labels) ·
`ease` (default: fast start, long landing) · `end` / `outDur`.
- The arrow is built on the map plane (even width on screen; one km-to-screen scale at the path's middle
  latitude). Tight bends are rounded on the inner side instead of folding. Paths may cross the antimeridian.
- Each frame of the growth is precomputed at mount and shown with feature-state: no geometry is re-sent per
  frame. Keep paths to what an arrow can say — it is a gesture, not a route trace (use `s.line` for that).

```js
const d = s.daylight({ date: '2026-06-21T12:00Z' })                          // a fixed moment
const d = s.daylight({ from: '2026-06-21T00:00Z', to: '2026-06-22T00:00Z', at: 1, dur: 15 })   // the clock runs
d.timeAt(t)          // → Date shown at time t (drive a clock: s.counter({ value: (t) => fmt(d.timeAt(t)) }))
d.sunAt(t)           // → [lng, lat] of the subsolar point (put a sun on the map, a track along the tropic)
d.isNight([lng, lat], t) · d.altitude([lng, lat], t)   // after official sunset? · sun altitude in degrees
d.night(t, below = 0.833)   // the night region as a GeoJSON Polygon (e.g. s.area of the dark at one moment)
```

The night side of the Earth, as a cool deep shade that deepens through the twilights to full night at 18°
below the horizon (astronomical), so the terminator is a gradient, not a line. It sweeps as time runs; on
the globe and on the flat map (all world copies). It sits under the scene's own lines, points and labels.

Options: `date` (a moment) **or** `from` + `to` (time runs from `at` over `dur`, ease `linear` by default) —
ISO strings with a zone or Dates · `opacity` — shade of full night (`0.62` dark themes, `0.32` light) ·
`twilight: true` (gradient to 18°) · a depth in degrees (`6` civil, `12` nautical) · `false` (one soft edge at
sunset) · `color` (`#rrggbb`; default a deep blue-black, slate on light themes) · `slot: 'mid'` (over water
and roads, under borders and labels) · `end` / `outDur`. It fades in over 0.8 s at `at`.
- Astronomy: the Astronomical Almanac's low-precision sun (mean longitude + equation of centre, obliquity)
  and Greenwich mean sidereal time; the subsolar point is good to ~0.05° (1950–2050), so the terminator is
  right to well under a pixel on a world map. Sunset/sunrise use −0.833° (refraction + solar radius).
- Drawn as one world raster (1024×768, Web-Mercator) whose pixels are shaded from the sun's altitude, re-painted
  (~3 ms) and re-uploaded only when the sun moves. Beyond 85° N/S (the mercator limit) nothing is drawn: on
  the globe the polar caps are not shaded.
- Create it before other `slot: 'mid'` elements if they must stay above the night.

## Points · bars

```js
s.points(items, {                     // items: [[lng,lat]] | [{lng, lat, …}] | GeoJSON points
  at: (d, i) => 2 + i * 0.02,         // per-point appear time (or a number + `stagger`)
  size: (d) => 3 + d.mag, color: (d) => …,   // numbers or functions
  pulse: true, glow: 0.8,             // ring burst on appear (seconds, or (d) => seconds | 0 for only some), soft halo
  decay: 4,                           // dims to 35 % over 4 s after landing: "now" reads against "before" ({ dur, to })
  label: 'name', labelMinZoom: 15,    // real names next to dots (collision-aware)
})                                    // a point lands with a white-hot flash that cools to its colour (flash: false to skip)
s.extrude(geom, { height: 381, color, at, dur })      // 3D block growing from the ground (a footprint from s.place)
s.bars(items, { value: 'pop', at: 2, stagger: 0.05 })  // columns rising by value (2.5D, use pitch): max (m, tallest), size (km),
                                                       // shape 'square' | 'round', color, scale, domain · bars.heights[i] → alt for a stem pin
s.buildingsRise({ at: 0.2, dur: 2.5 })                // the whole 3D city grows in
```

## Density · heat · hexbin

"Where is it dense?" for point data (every café, every quake, every accident). Both take items like
`s.points`: `[[lng, lat], …]` · `[{ lng, lat, … }]` · GeoJSON points.

```js
const heat = s.heat(items, {          // a heat surface that accumulates point by point
  at: 1, dur: 4,                      // points arrive in data order over dur
  grow: 'order',                      // 'order' · false (the whole surface eases in) · (d, i) => seconds (per point, e.g. a date)
  weight: 'mag',                      // property name or (d, i) => number (relative to the average point)
  radius: { km: 0.4 },                // footprint of one point; a number = px at the camera's zoom at `at`; default: from the data
  intensity: 1,                       // × the automatic calibration (the densest spots just reach the core)
  colors: [low, mid, core], opacity: 0.85, fade: 0.6, slot: 'top',
})
heat.countAt(t)                       // points arrived by t (for a counter) · heat.km (radius, after the first frame) · heat.colors

const hx = s.hexbin(items, {          // points binned into hexagons: flat cells, or 2.5D columns
  size: 0.5,                          // km between neighbouring cell centres (default: 1/14 of the data's extent)
  value: 'count',                     // 'count' · 'sum:field' · 'mean:field' · 'max:field' · (bin) => number
  height: 900,                        // m for the tallest column · 0 / false = flat cells (default) · true = automatic
  min: 2,                             // drop cells with fewer points
  colors: [low, mid, high], scale: 'sqrt', domain: [lo, hi],   // 'linear' · 'sqrt' (default) · 'log'
  gap: 0.08,                          // hairline between cells (fraction of the cell)
  at: 2, dur: 0.9, stagger: 0.012,    // per-cell rise; stagger default ≈ 2.2 s spread over all cells
  order: 'center',                    // wave from the densest cell outward · value west east north south none · (a, b) => n on bins
  opacity, slot,
})
hx.bins                               // [{ center, count, value, items, color, t }], highest value first
hx.top(3)                             // the n densest → s.pin(b.center, name, { kind: 'stem', alt: hx.heightOf(b), at: hx.timeOf(b) })
hx.heightOf(b) · hx.timeOf(b) · hx.colorOf(b)   // final column height (m) · when it has landed · its colour
hx.domain · hx.colors · hx.scale      // for a legend: s.ramp(hx, …)
```

- **Ramp.** Default for both: a dim, desaturated accent → the accent → a core, interpolated in OKLab so
  lightness steps evenly. On dark themes the core is a pale near-white; on light ones (`paper`) a deep
  shade of the accent — density always moves away from the background. The heat's alpha eases in from 0
  (no band at the edge). `colors` overrides (2+ colours).
- **Heat radius and zoom.** MapLibre's heatmap radius is in screen px; `s.heat` converts the footprint to
  km and follows the ground (`radius` grows ×2 per zoom level), so the surface keeps its shape while the
  camera moves. Outside 5–190 px the radius is clamped and the intensity compensates for the overlap the
  clamp adds or removes (zoomed far out it does not blow out; zoomed far in it does not break into blobs).
  Default radius: 2× the median distance to each point's 6th neighbour. Intensity is calibrated from the
  data (a high quantile of the summed kernels reaches the core; one outlier does not dim the rest).
- **Heat build-up.** Each point's weight eases in over `fade` s (default from the spacing, 0.45–1.2 s).
  The clock behind it is a MapLibre global-state value that moves at 15 Hz only while points are arriving;
  each move re-buckets the heat source (a worker round trip). Measured on 1 354 points at 1080p (RTX 3070,
  shared): **+11 ms/frame during the build-up** (draw+wait 19.4 vs 7.7 ms without the layer; 30 Hz would be
  +20 ms), ~+1 ms/frame once built or with `grow: false` (paint-only changes).
- **Hexbin.** Binned once at mount on the Web-Mercator plane (pointy-top hexagons, axial coordinates,
  cube rounding; cell size true at the data's mean latitude); deterministic. One GeoJSON source; cells
  animate through feature-state (no `setData`). Columns: the footprint of a column that has not started
  would show (extrusions ignore alpha), so a filter on the start time lets columns in at 15 Hz (a column
  shows its flat footprint for at most one frame before rising). Measured: **+3 ms/frame during the rise**
  (draw+wait 21.9 vs 18.7 ms), 0 once all have landed. Flat cells: feature-state only.
- **Look.** Extrusion lighting boosts dark colours and dims light ones on the lit faces, which flattens a
  ramp: column colours are pre-compensated from the style's light so the tops show the ramp; walls are darker
  (vertical gradient on). Colour spans the values present (the emptiest cell is the dim end); heights grow
  from 0. A rising column's top runs a little lighter and cools as it lands.
- With 3D buildings on, both sit in `slot: 'mid'` (under the buildings) by default; otherwise `'top'` (over
  roads and buildings, under labels). For hex columns, prefer `buildings: '2d'` or `false` — real buildings
  and data columns compete. Map labels draw over columns: use `labels: 'none'` (or few) in 2.5D shots.
- Bloom (`post.bloom`) keeps the heat crisp: cores glow a little, the dim fringe does not turn to haze.

## Pins and labels

```js
s.pin([lng, lat], 'Marco Zero', { at: 2, sub: 'Recife Antigo' })           // side chosen automatically; side: 'left' to force
s.label([lng, lat], 'PLACE DES VOSGES', { at: 3, style: 'place' })         // text only, centred on the point
s.pin(p, 'Canal de Suez', { offset: [70, -60], style: 'note' })            // label displaced with a leader line
s.pin(p, 'Empire State', { kind: 'stem', alt: 381, sub: '381 m · 1931' })  // alt = metres above ground (roof labels)
s.mover(line, { icon: 'plane', size: 44 })                                 // rides the line as it draws; rotates to heading
s.pin(p, 'Louvre', { kind: 'num', at: line.timeAt(p) })                    // numbered stop: 1, 2, 3… in creation order (or n: 7)
s.ping(p, { at: 4 })                                                       // sonar rings: "it happened here", no words
s.spotlight(p, { at: 8, end: 12, radius: 180 })                            // dim the frame except a soft circle on p
```

- `kind`: `dot` · `ring` · `pulse` (radiating) · `stem` (vertical leader, label on top — best in 2.5D) · `num` (numbered disc, `n`) · `none`
- `ping`: `count: 3` rings, `every: 0.55` s apart, `size: 150` px across, `dur: 1.8` (one ring's life), `width: 2`, `dot: true` (centre dot), `color`. `count: Infinity` + `end` repeats.
- `spotlight(target)`: `target` = `[lng, lat]`, a geometry/place (circle fits its box), or a line (follows its drawing head). `radius` px (default 190, or fitted), `dim: 0.62` (0.26 on light themes), `feather: 0.6`, `color`, `dur: 1.2` (the iris closes in), `end`.
- `side`: `right` `left` `top` `bottom` `center` (omit it: the clearest side is picked) · `style`: `city` · `place` (spaced caps) · `water` (serif italic) · `note` · `tag` (mono)
- `icon`: `plane` · `arrow` · `ship` · `car` · `dot`, or an SVG string (48×48, pointing up). `end` hides it. `shadow: false`, `halo: false` to drop the cast shadow / outline.
- Bigger label: `textSize: 30` (default 25; `sub` scales with it). Pins stay until `end`.
- Pins along a route: `s.pin(p, name, { at: line.timeAt(p), sub: `km ${Math.round(line.kmAt(p))}` })`.

## Hand-drawn annotations · mark · arrow · measure

The editor's pen on the map: a loop round a place, an arrow with a short note, a dimension line with
the true distance. Each one draws itself on like a real stroke (quick start, slower in curves, a soft
settle) with pen pressure (thin where it lands and lifts). The shape is fixed by `seed` — it never
moves or "boils" between frames. Use them sparingly: one loop and one arrow say more than six.

```js
s.mark(p, { at: 2 })                                         // a loop round a place (constant size on screen)
s.mark(pin, { at: 2 })                                       // …round a pin's label and dot
s.mark(await s.place('Ilha de Marajó'), { at: 2 })           // …round an area: fixed on the map, scales and tilts with it
s.mark(pin, { shape: 'underline', at: 3 })                   // under a pin's name (or a caption: s.mark(caption, …))
s.mark(pin, { shape: 'highlight', at: 3 })                   // a marker swipe across a pin's name
s.mark(p, { shape: 'cross', at: 4 })                         // X marks the spot
s.arrow({ offset: [240, -150] }, loop, { label: 'o ponto mais a leste\ndas Américas', at: 3 })
s.arrow([lng, lat], pin, { at: 5 })                          // from a place to a place / an element
s.measure(pinA, pinB, { at: 10 })                            // dimension line + "3.091 km" at its middle
```

- `mark(target, o)`: `target` = `[lng, lat]` · a geometry / `s.place()` result · a pin, label or text element.
  `shape`: `circle` (default; a tilted loop that runs on 9–15 % past its start) · `underline` · `cross` · `highlight`
  (`underline` / `highlight` need a pin, label or text element). `size` px for a point (loop radius 40, cross 15),
  `pad` (px round words, default 8; ×factor round an area, default 1.14), `width` (px, 4), `color` (accent), `seed`.
  `dur`: 0.8 loop · 0.5 underline / highlight · 0.6 cross.
- `arrow(from, to, o)`: `to` = `[lng, lat]` or an element with a place (pin, label, ping, mark — it stops short of a
  pin's dot or the loop of a mark on a point or label, on the side it comes from). `from` = `[lng, lat]`, an element, or `{ offset: [dx, dy] }` px
  from the target (comes in from empty space, constant size). `label`: a short note (serif italic, `\n` for a second
  line) at the tail — written first, then the arrow leaves it (`dur` is the stroke, 0.8 s). `curve` (bow, ±0.13–0.2
  seeded; `0` = straight), `head` (px, `false` = none), `gap` (px short of the target), `width` (3.2), `color`, `seed`.
- `measure(a, b, o)`: `a`, `b` = `[lng, lat]` or pins. Follows the true great circle, drawn like a ruled line, with
  the distance (`s.geo.haversine`, locale format) written at its middle — along the line when it is near level, else
  beside it. `unit`: `km` · `mi`; `decimals` (0 from 100, else 1); `label` (your text, `false` = none);
  `offset` px sideways; `gap` px kept clear at each end (default: just outside a pin's dot); `ticks` (`'auto'`: only at
  ends without a pin dot · `true` · `false`); `width` (2.8), `color`, `dur: 1.3`. `.km` is the distance.
- All three take `at`, `dur`, `end`, `outDur` (0.5: they fade out — un-drawing reads as a rewind). Marks on a point and
  offset arrows keep their screen size, so end them before a big zoom; loops round an area and arrows / measures
  between places follow the map. On the globe they hide behind the limb.

## Atlas lettering · pathText · areaLabel

```js
s.pathText(geom | line, 'Rio São Francisco', { style: 'water', at, size: 22, spacing: 0.12, side: 'above' })
                                      // lettering along a path: a river, a road, a border; reads left to right
s.pathText(line, 'Rio São Francisco')  // on a drawing s.line(): letters arrive as the head passes them
s.areaLabel(await s.place('Minas Gerais, Brasil'), 'Minas Gerais', { at: 1, spread: 0.6, curve: 0.05 })
                                      // spaced capitals across a region, along its long axis
```

Both lie on the map like printed lettering: they tilt with the pitch, wrap the globe, sit under pins, and
scale with the map (`size` is px at the zoom the camera has when the lettering has arrived; `zoom: 6`
pins that reference). They fade by themselves when the word gets too small to read, too large, or
reaches the edge of the frame. Base-map labels with the same name are left out.

`pathText` — `geom`: coords · (Multi)LineString / Feature (pieces, e.g. OSM ways, are joined end to end) ·
route · `s.line()`. The path is smoothed for the label only; the straightest stretch near the middle
of the path that is in frame is chosen (`pos: 0..1` to choose). Letters appear from the path's start toward
its end over `dur` (1.6 s); on a drawn line they follow the head (`follow: false` to use `at` instead). `end` fades out.
- `style`: `water` (serif italic, the default — rivers, seas) · `road` (on the line, cut out by a halo) ·
  `border` (spaced condensed caps) · `note` (small sans)
- `side`: `above` · `below` · `on`; `offset` (em) adds to the gap. It keeps clear of the real path where it meanders.
- `spacing` tracking in em · `size` px · `repeat: true | n` copies along a long path · `color` · `opacity` ·
  `halo` (px, `false`) · `font` (`Bamba Sans`, `Bamba Sans Medium`, `Bamba Condensed`, `Bamba Serif Italic`) · `upper`
- Sits above the scene's lines; base-map labels it would cover give way to it.

`areaLabel` — `geom`: Polygon / MultiPolygon / Feature / `s.place()` of a region (the largest part is used).
The baseline runs through the region's visual centre along its long axis (kept within ±38° of the frame's
horizontal; `angle` in degrees to force), bowed by `curve` (rise ÷ length, default 0.06; 0 = straight)
toward the side that keeps it inside. Tracking makes the word span `spread` (0.7) of the region; when there
is too little room the type gets smaller instead. Upper-case (`upper: false` to keep the case), quiet:
`fg` at `opacity` 0.5, no halo. Letters arrive left to right over `dur` (1.8 s).
- `style`: `region` (condensed caps, default) · `country` (medium caps) · `water` (italic caps, for seas)
- `size` px (26) · `color` · `opacity` · `halo` · `font` · `zoom`
- Sits under the scene's lines, borders and labels, above areas drawn at the default `slot`.

Limits: with `terrain` or pitch > 60° MapLibre loads lower-zoom tiles in the distance, where far letters
of a map-scaled word are drawn smaller. Non-Latin scripts fall back to the server's glyphs (no measured spacing).

## Text and numbers

`pos` is a 3×3 grid: `tl t tr / l c r / bl b br`, or `[x, y]` px. Elements sharing a corner stack.

```js
s.caption('De Boa Viagem a Casa Forte', { at: 0.5, end: 6, sub: 'Recife, Pernambuco' })   // default bottom-left
s.title('…', { pos: 'bl' })       s.note('…', { pos: 'tr' })
s.text('…', { style: 'serif', in: 'mask', out: 'fade', pos: 'tl', size: 40, color: s.c.amber })
s.counter({ to: 1234, unit: 'km', label: 'percorridos', at: 2, dur: 8, pos: 'br', decimals: 1 })
s.counter({ follow: line, to: route.km, unit: 'km' })            // tied to a line's drawing progress
s.ticker({ value: (t) => items.filter((d) => d.t <= t).length, unit: 'cafés', pos: 'br' })   // any function of time
s.date({ from: '2022-02-24', to: '2026-11-01', at: 2, dur: 15, pos: 'tl', format: { month: 'short', year: 'numeric' } })
s.legend([{ color: s.c.signal, label: 'Ocupado', kind: 'fill' }], { pos: 'bl', at: 1 })      // kind: fill hatch line dash dot
s.timebar({ from: '2022-04-01', to: '2026-11-01', at: 2, dur: 15, marks: [{ at: '2023-05-20', label: 'Bakhmut' }] })
s.counter({ follow: line, unit: 'km', decimals: 1, roll: true })  // rolling (odometer) digits
s.routebar(line, { stops: [{ at: A, label: 'Paris' }, { at: B, label: 'Turim' }, { at: C, label: 'Roma' }], km: true })   // journey strip
s.profile(line, elevations, { unit: 'm', label: 'Altitude', pos: 'bl' })   // sparkline that fills with the line
s.scalebar({ pos: 'bl', north: true })                           // true scale at the centre, follows zoom
```

- `style`: `caption` (38px) · `title` (68px) · `note` (24px) · `serif` (italic) · `quote` · `mono`
- `in`: `rise` (default) · `mask` · `fade` · `blur` · `words` · `chars` · `type` · `track` · `wipe` · `none` — `out`: `fade` · `blur` · `drop` · `wipe`
- also: `size`, `color`, `weight`, `upper`, `tracking`, `font: 'sans'|'serif'|'mono'`, `italic`, `width` (wrap), `align`, `offset: [x, y]`, `plate: false`
- Text that takes turns in one corner: end each `outDur + 0.1` s before the next `at`, or they stack for a moment.
- `routebar(line)`: a hairline under the shot (`pos: 'b'`, `width: 900`) filling as the line draws; each stop ticks on when the head passes. `stops[].at` = `[lng, lat]` (snapped) or 0..1, `label`, `sub`; `km: true` writes the distance under each. Crowded labels alternate above/below. Replaces captions on journeys.
- `profile(line, values)`: `values` = numbers spaced evenly along the line, or `[km, value]` pairs. `width: 440`, `height: 72`, `unit`, `label`, `decimals`, `fill: 0.22`, `min`/`max`, `readout: false` (no value above the head).
- `scalebar`: `units: 'metric'|'imperial'`, `max: 150` (longest bar, px), `north: true` adds a needle that turns with `bearing`.

## Locator inset · ramp legend

```js
s.locator({ pos: 'tr' })                                          // where in the world: region chosen from the camera
s.locator({ pos: 'tr', region: 'BR', highlight: roraima, label: 'Brasil', size: 150 })
s.locator({ region: 'world' })                                    // a small orthographic globe
const ch = s.choropleth(states, { value: 'pop', colors: [low, high], scale: 'log' });
s.ramp(ch, { pos: 'bl', label: 'População', unit: 'hab.', width: 260 })   // the map's colour scale, ticks at round values
s.ramp({ colors: [a, b, c], domain: [0, 40], scale: 'linear' }, { label: 'Temperatura', unit: '°C' })
ramp.point(636707, { at: 5 }).point(44.4e6, { at: 8 }).point(null, { at: 11 })   // caret slides to a value; null hides it
```

- `locator`: an outline of the region in hairlines with the camera's view marked — a dot while the view is small on the inset, the frame's footprint (4 projected corners, so pitch and bearing show) once it is large enough to read. No box, no second map: an SVG drawn once from Natural Earth outlines, simplified for its size, specks dropped.
  - `region`: ISO code (`'BR'`, `'BRA'`), country name (English or Portuguese), several (`['AR', 'CL']`), a continent (`'South America'`, `'Europa'`… — Europe leaves Russia out, Asia takes it in), `'world'` (orthographic disc centred on where the camera spends the video), or a Feature / FeatureCollection / `s.place()` result. Default: the country the camera looks at most, widened to its continent (then the world) if the view is usually larger than it.
  - `highlight`: same forms as `region` — lit inside the silhouette (a state inside its country). `label`: small caps under the drawing. `size: 150`: longest side, px. `view: false`: no mark. `color`: the mark (default accent).
  - Hides itself while the whole region is in view (fades out when the camera pulls back, in again when it goes down; hysteresis on the camera timeline, flickers under 1 s ignored). `hide: false` keeps it. Its entrance (outline traces, land fills, highlight lights, mark lands with one ring) plays the first time it is shown.
  - Region antimeridian-safe (Russia, Fiji); far territories that would shrink the drawing (French Guiana for France) are left out.
- `ramp(source)`: `source` = a choropleth (colours, `domain` and `scale` read from it; the bar shows the colours at the layer's fill opacity, as the map does; enters with the choropleth's reveal) or `{ colors, domain: [min, max], scale: 'linear'|'sqrt'|'log' }`.
  - `width: 260`, `label`, `unit` (mono, after the label), `ticks: 4` (target count of round values — 1·2·5 steps, log scales by decades; fewer when crowded; an array for exact values; `0` none), `format: (v) => string` (default: `Intl.NumberFormat(locale)`, compact from 100 000 — "1 mi", "500 mil"), `marker: value` (caret at the end of the entrance).
  - Tick labels never collide: crowded ones drop out (the top of the scale is kept).
  - `ramp.point(value, { at, dur: 0.9 })`: the caret slides there; the first one drops in; `null` fades it out.

## Ease

`glide` (camera default: minimum-jerk, no kick at the start, long soft landing) · `smooth` (symmetric minimum-jerk) ·
`inOut` `in` `out` · `inOutSine` `outSine` · `inOutCubic` `outCubic` ·
`outQuart` `outQuint` `outExpo` · `outBack` `spring` (overshoot) · `linear`, or any `(p) => p`.

## Look · lens, grade, letterbox, transitions

```js
export const config = { post: { tiltShift: 0.6, grade: 'warm', letterbox: 2.39 } }   // the finish, all optional
post: { tiltShift: { amount: 0.6, focus: 0.55, band: 0.3, pitch: true } }               // focus band, frame-height fractions
post: { grade: { base: 'dusk', amount: 0.5 } }                                          // a preset, scaled
post: { grade: { split: ['#020106', '#fff7ef'], saturation: 0.96, contrast: 1, lift: 0 } }
post: { letterbox: { ratio: 2.39, color: '#000' } }
post: { halation: 0.4 }                                                                 // red fringe on the brightest map strokes

s.transition({ at: 8, dur: 1, kind: 'dip' })                     // dip to the background (or color) over a cut at 8 s
s.camera.to(viewB, { at: 8, dur: 0 })                            // …the cut itself
s.transition({ at: 8, kind: 'wipe', dir: 'right', feather: 0.14 })
s.transition({ at: 8, kind: 'iris', on: [lng, lat], next: [lng, lat] })
s.transition({ at: 8, kind: 'blur', strength: 1 })               // defocus out and back in
```

`config.post` keys are checked: an unknown key throws with the valid list (`vignette`, `grain`,
`grainMotion`, `bloom`, `haze`, `tiltShift`, `grade`, `letterbox`, `halation`). All passes are off by
default; a scene that sets none draws exactly as before.

`tiltShift`: the map (not pins or text) softens with distance from a horizontal focus band — the
miniature look of a pitched city shot. `focus` = band centre (0 top … 1 bottom, default `0.55`), `band`
= its height (`0.3`); blur rises smoothly through two levels to the top and bottom edges. Strength follows
the camera's pitch (0 top-down → full from ≈ 50°), so one setting holds through a crane; `pitch: false`
applies it at any pitch. `0.5`–`0.7` reads as lens depth, `1` as a toy model.

`grade`: a finishing lean of the map's colour (text and pins keep their designed colours). Presets:
`'warm'`, `'cool'`, `'dusk'` (cool shadows, warm highlights, a touch less saturation), `'bleach'`
(−20 % saturation, slight contrast), `'neutral'`. Each moves the palette by 2–5 %: you notice it when
toggled, not when watching. `split: [shadows, highlights]` — the shadow colour lifts the blacks toward
its hue, the highlight colour leans the brights; keep them within a few levels of black / white.
`amount` scales a preset; `lift` (0–0.05) raises the blacks evenly. `saturation > 1` and `contrast`
cost one extra full-frame copy.

`letterbox`: bars top and bottom for a wider frame (`2.39` scope, `2` univisium, `1.85`). The 3×3 text
grid, scrims, vignette and credit move inside the picture; geo-anchored pins and labels are simply
cropped by the bars, so frame them inside. `scene.overlay.picture` = `[x0, y0, x1, y1]` of the visible
picture (stage px). A ratio narrower than the frame (e.g. on 9:16) does nothing and warns.

`halation`: a tight red-orange fringe around the brightest strokes of the map (routes, bright lines on dark
themes) — narrower and warmer than `bloom`. Subtle; `0.3`–`0.6`.

`s.transition(o)` lays a transition over a camera cut. `at` = the moment of the cut, `dur` = total length
(dip `0.9`, wipe / iris `1.1`, blur `1`). The frame closes over `[at − dur/2, at − hold/2]`, stays fully
covered through the cut, and opens over `[at + hold/2, at + dur/2]` (`hold`: dip `0.08`, others `0`;
`ease` of each half: `'inOutCubic'`). As a timeline element it is busy from `at − dur/2` to `at + dur/2`
(`el.at`, `el.end`; `el.cut` = the cut). It draws over everything — map, pins, text, credit — and under
the letterbox bars.
- `dip`: to `color` (default `theme.bg`) and back.
- `wipe`: a soft-edged band of `color` travels across the frame and on, covering the old shot with its
  leading edge and uncovering the new one with its trailing edge. `dir`: `'right'` `'left'` `'up'`
  `'down'` or an angle in degrees; `feather`: edge width as a fraction of the frame (`0.14`).
- `iris`: a circle closes on `on` (`[lng, lat]`, followed as the camera moves; default the centre) and
  opens on `next` (default `on`). `feather` `0.015` of the diagonal.
- `blur`: the whole frame defocuses (quarter-resolution blur, eased) into the cut and refocuses after it;
  `strength` scales the radius. Needs direct capture; with `--screenshots` it falls back to a dip.

A true cross-dissolve between two camera positions would need two map renders per frame: not available.
Put a dip or a blur over the cut instead.

Cost at 1080p (RTX 3070, `Overlay.draw()` + readback, 80 frames; baseline `draw()` 3.9 ms): `tiltShift`
+1.7 ms · `grade` +0.4 ms (fills only) / +0.6 ms (`bleach`, with the filter copy) · `halation` +0.9 ms ·
`blur` transition +0.6–1.4 ms while active · `letterbox`, `dip`, `wipe`, `iris`: overlay DOM, no canvas
pass (one style write per frame while active). With nothing set: one branch in each hook. The renderer's
`--stats` "compose" stage varies 1.4–5.4 ms between identical runs here, which hides these differences;
the figures above come from timing `draw()` in a loop.

## Design rules

1. **The map is the hero.** No centred title cards, no "eyebrow + giant headline", no boxes, badges
   or emoji. Words live small in a corner; `caption` + `sub` is usually all the text a shot needs.
2. **One accent colour per scene** (a second only to compare two things). Everything else stays neutral.
3. **Show numbers, not adjectives.** A counter, a date or a `%` beats a sentence.
4. **Never a frozen frame.** Add `camera.drift` or a slow `orbit` under static shots; end with ≥ 2 s of hold.
5. **Stage it.** Establish the place (0–2 s) → reveal the subject → land on the conclusion. Stagger
   entrances by 0.3–0.6 s instead of showing everything at once.
6. **Turn the map down to turn the story up.** `labels: { countries: true }` or `'none'`,
   `roads: false` at country/world scale; keep `streets` only at zoom ≥ 14.
7. **Short, real, specific text.** Sentence case, ≤ 6 words, real names and units, in the viewer's
   language (`lang`, `locale`). Credit non-OSM data with `credit`.
8. **2.5D needs light and height**: `buildings: '3d'` or `terrain` + `pitch: 55–65` + a little `bearing`.

## Checks

```bash
node bin/bamba.js check <scene>            # text report: findings by level, places looked up, timeline. No frame is rendered
node bin/bamba.js check <scene> --deep     # + the checks that need pixels (a few low-resolution frames, 3–10 s more)
node bin/bamba.js check <scene> --strict   # exit code 2 when there is any error or warning (for scripts and agents)
node bin/bamba.js check <scene> --json     # { findings: [{ level, from, to, msg, key }], places, timeline, info }
node bin/bamba.js check <scene> --all      # every finding (the report shows the first 24)
```

Every finding has a level and the time (or time range) it was seen at, and says what to do about it:
`error` — plainly broken on screen (text cut by the frame, an element that never shows) ·
`warn` — a viewer would notice (overlaps, a flash of text, a whip of the camera) ·
`hint` — taste: worth a look, fine to ignore. Fix errors and warnings; read the hints.
The first family (always on): screen text that leaves the frame or overlaps other screen text, a pin label
under screen text, a pin that appears off-camera, a line drawn outside the shot, over-long text.
With `post.letterbox` the frame that counts is the picture between the bars.
`examples/extras/audit-layout.js`, `audit-motion.js` and `audit-pixels.js` are broken on purpose: each
provokes every finding of its family once.

### Layout

Geo-anchored words (pin labels, and any device with `text` whose root `el` lives on the map) are measured
every 0.5 s and at the moment each one settles, with the camera where it is then. A finding has to last
(≥ 1 s, the margin hint ≥ 1.5 s) to be reported; elements under 30 % opacity (mid-fade) are not judged, and
the frame-edge and margin checks skip a point the camera is carrying past (> 140 px/s).

- **labels overlap** — two map labels cover each other while both are on screen (also after the camera moves) · `warn`; `error` when one hides more than half of the other
- **label cut by the frame** — the label runs off the frame while its point is in frame, at rest · `error`
- **label in the safe margin** — the label sits well inside `config.margin` (more than ~45 % of it) · `hint`
- **label covers a marker** — a label over another pin's dot, a ping's centre or a mover (not its own) · `warn`
- **dots on top of each other** — two pins whose dots coincide at the current zoom · `warn`
- **line head under a label** — a drawing line's head hidden by a label for ≥ 1 s · `hint`
- **label on the credit line** — a map label over "© OpenStreetMap" (bottom right) · `warn`
- **screen text on the credit line** — a screen element covering the credit · `warn`
- **starts after the end** — `at ≥ duration`, never seen (any element, map or DOM) · `error`
- **ends before it starts** — `end ≤ at` · `error`
- **never on screen** — a geo element that is never inside the frame during its life (globe: always on the far side) · `error`
- **on screen too briefly** — a labelled geo element on screen < 1.5 s of a life ≥ 2.5 s (the camera leaves first) · `warn`
- **mover off-frame** — a mover outside the frame for more than half of its trip · `warn`

Conventions the checks rely on (new devices are covered without naming them): a geo-anchored element has
`el` inside `overlay.geo` and an anchor `lnglat` (or `line` + `frac(t)` when it rides a line); its words are
in `inner` / `lab` / `label` / `labelEl` / `textEl` / `noteEl` / `note` (a DOM node), or in a descendant whose
class contains `label`, `note` or `text`, and it exposes `text`; its marker is `dot` (or `ic` for an icon).

### Automatic label side

```js
s.pin(p, 'Fiesp')                       // no side: the clearest of right / left / top / bottom over the label's life
s.pin(p, 'Fiesp', { side: 'left' })     // forced (also: offset, kind 'stem', or no text → not placed)
```

- Each side is scored at the moment the label settles (half the weight) and at up to 5 moments spread
  over the rest of its life (the other half), with the camera where it is at each.
- It pays for: leaving the frame (heavy), entering the safe margin (light, and only where the point
  rests), covering labels already placed or fixed-side, screen text, the credit line, other pins' dots
  and movers. Another side must beat `right` by more than 3 % of the label's area, so rows of labels
  stay on one side. Drawn lines are not weighed (it broke tidy rows along routes into zig-zags).
- Deterministic; runs once at mount, one camera jump per sample moment shared by all pins (~10–25 ms for 30 pins).

### Motion and pacing

`bamba check` also judges how the film *moves*, from the timeline alone (no frame is rendered, ~20–40 ms
per scene). The camera is sampled at the frame rate; screen speed is the mean speed of five ground points
(centre and ±30 % of the frame), in **frame-widths per second** (the frame's long side), on a flat map
or a globe. Thresholds live in `MOTION` (exported by `src/runtime/audit/motion.js`).

```text
warn   camera pans 2.5 frame-widths/s … too fast to follow; give camera.to() 2.4–3.0s dur ≈ 2s
warn   camera kicks off at the seam of camera.to() 5.0–6.5s (0.00 → 0.34 frame-widths/s in one frame)
hint   the last camera move lands at 18.8s, 1.2s before the end — … extend duration to ≈ 21s
```

Camera
- *Too fast to follow* — ground speed > 1.5 frame-widths/s for ≥ 0.2 s: hint; > 2.5: warn. Names the move and the `dur` that would fix it. Hard cuts (`dur: 0`, `camera.cut()`), shakes and dollies are exempt.
- *Jolt* — the velocity jumps by ≥ 3 frame-widths/s² within one frame and ≥ 5× its neighbours (a kick or a dead stop, not a cut): warn. Names the segment seam; remedies: overlap the moves, `glide`, `camera.smooth()`.
- *Frozen frame* — ≥ 1.5 s with the camera still (< 0.0008 frame-widths/s; `breathe()` alone is ~0.002) and nothing entering, leaving, drawing, counting or pulsing: warn.
- *Camera never moves*: warn. *Camera only breathes* (no move at all): hint.
- *Ends mid-move* — camera faster than 0.18 frame-widths/s on the last frame: warn.
- *End hold* — the last arrival or camera move (> 0.06 frame-widths/s) lands < 1.5 s before the end: hint; < 0.6 s: warn.
- *Late arrival* — an element first appears in the last second: warn. *Never shows* — `at` ≥ duration: error.

Pacing
- *Reading time* — text (screen text, pin and label names + `sub`) readable (from 70 % of its entrance to 30 % of its exit) for < 85 % of 0.3 s + 0.05 s/character: hint; < 60 %: warn.
- *Flash* — an element on screen < 0.5 s (`end + outDur − at`): warn.
- *Label mid-whip* — a geo label whose point moves > 0.6 frame-widths/s during its entrance: hint; > 1.2: warn.
- *Drawing speed* — a line head crossing the screen > 1.4 frame-widths/s for ≥ 0.2 s (measured relative to the camera, so a followed line passes): hint; > 2.4: warn.
- *Crowding* — ≥ 4 DOM elements arriving within 0.07 s (movers and counters riding a line excluded): hint. ≥ 4 screen texts on at once: hint.
- *Dead air* — ≥ 4.5 s with nothing arriving, drawing or moving (> 0.12 frame-widths/s) while more is to come: hint.

Timing slips
- `end` before `at`: error; `end` before the entrance has finished: warn.
- A line still drawing when the video ends: warn; starting after it: error.
- A counter still changing on the last frame: warn.
- `camera.follow` / `track` running > 1 s outside the draw of its line(s): warn.

Taste
- *One accent* — more than 3 distinct saturated hues across element colours (`o.color` strings; gradients, choropleths, heat, hexbins and scenes with a legend are skipped): hint.

Fixture: `examples/extras/audit-motion.js` provokes each finding once.

### Deep check (`--deep`)

```bash
node bin/bamba.js check <scene> --deep            # + the checks that need pixels (a few low-res frames)
node bin/bamba.js sheet <scene> --deep            # the contact sheet, with the deep findings in its report
BAMBA_PXDEBUG=1 node bin/bamba.js check <scene> --deep   # also prints every raw measurement (stderr), for tuning
```

Plain `check` renders no frame. `--deep` opens the page at half size (960×540) and renders ~8–18
sample moments (`keyTimes`, plus one moment for each text that is fully in at none of them), then
each element's entrance and exit. Cost: 3–10 s in the page for a 20 s scene (≈13 s on a busy GPU),
on top of the plain check. Findings are deterministic: same scene → same report. Keys start `px:`.

- **Text legibility** (`px:leg`, warn) — every text-bearing element fully in at a sample time. The frame
  is composed twice: as is, and with the glyphs made transparent (halos, `.b-plate`, scrims stay), so
  the background is measured with everything the framework does to help. Glyph pixels = where the two
  differ; text colour = the glyph cores as rendered. Fires when the WCAG ratio is < 2.4:1 on the mean
  or < 1.8:1 in the worst text-height cell, or when the background is busy (luma σ + edge energy over
  75 % of the text's own luma contrast, with a mean ratio under 5:1). A text that should be visible
  but leaves no glyph pixel at all is reported as *practically invisible* (its colour is the background's).
- **Text over the scene's drawing** (`px:over`, hint; warn if ≥ 20 % or worst contrast < 4:1) — in the
  map canvas under the label box: saturated pixels ≥ 35 luma brighter than the box's median, > 8 % of
  the box, forming thin structures (pixel-weighted run < 12 px) — a line, an area edge, points; a label
  inside a filled area is not flagged.
- **Empty frame** (`px:empty`, hint; warn when held ≥ 1.5 s) — the map canvas (192 px wide) has luma
  σ < 3 and edge energy < 0.4: open water at high zoom, beyond the data, tiles missing. From a flat
  sample it walks out in 0.5 s steps to report how long it lasts.
- **Pops** (`px:pop`, warn) — each element's `at` and `end` (not on a `dur: 0` camera cut; up to 40,
  text first) is rendered in isolation: camera, map-label clock and every other element frozen at that
  moment, only the element's own time moving. It pops when one frame holds ≥ 70 % of its change (to
  its settled state or its peak) and that change is worth ≥ 60 full-contrast pixels. Says where.
- **Frozen picture** (`px:frozen`, warn) — up to 6 sample moments compared with the frame 0.6 s later;
  identical (no pixel differs by more than 6/765) = frozen. Measured counterpart of the analytic check.
- **Brightness** (`px:bright`, hint) — dark theme, mean frame luma over 36 %: a large fill or glow
  washes the frame out.

Without HTML-in-canvas (`&nocomp`) only the map is measured (empty, frozen) and one hint says so.
Not built (not reliable enough to earn their seconds): accent-hue discipline, subject in the vignette corners.

## Rendering and troubleshooting

- `bamba render` flags: `--scale 2` (4K) · `--fps 60` · `--from 4 --to 8` (a slice) · `--crf 18` (higher
  quality; default 23) · `--blur 8` (motion blur, experimental: 8 sub-frames per frame, several times the render time; fewer samples ghost on fast moves) · `--draft` (half size, fast preset) · `--workers n`.
- *Wrong place on the map* → check `[lng, lat]` order; `console.log('[bamba]', value)` prints in the CLI.
- *geocode found the wrong thing* → add city/country to the query, or pass coordinates.
- *Map labels under my text* → move the text to another `pos`, or reduce `labels`.
- *Tilted `fit` is too far/close* → use `center` + `zoom`.
- *Slow first run* → tiles are downloaded once; re-runs use the cache. `--offline` forbids network.
