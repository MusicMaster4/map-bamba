# Changelog

## 0.4.0 (unreleased)

The hand-made layer, and checks that judge a film the way an editor would. Everything new is opt-in:
a scene that uses none of it renders exactly as before, at the same speed.

### Checks
- Findings now have a level (`error` · `warn` · `hint`), a time range and a remedy. `bamba check --strict`
  exits 2 on any error or warning; `--json` prints the findings as data; `--all` lists every one.
- **Layout**: map labels against each other, the frame edge, the safe margin, other pins' dots, movers and
  the credit line, for as long as they are on screen (not only when they appear); elements that can never
  be seen (`at` after the end, `end` before `at`, never in frame, always behind the globe); pins on screen
  too briefly; movers travelling off-frame.
- **Motion and pacing**, from the timeline alone: a camera too fast to follow, jolts between moves, frozen
  frames, ending mid-move or without a hold; reading time for every text and label, flashes, labels
  arriving mid-whip, lines drawn faster than the eye, crowded entrances, dead air, lines or counters still
  running on the last frame, more than three accent colours.
- **`bamba check --deep`** renders a few small frames and measures them: text legibility against what is
  really behind it (halos, plates and scrims included), text on the scene's own lines, empty frames,
  anything that pops in or out in one frame (each entrance and exit rendered in isolation), frozen and
  washed-out frames. 3–10 s for a 20 s scene; `bamba sheet --deep` prints them with the sheet.
- Automatic label placement scores each side over the label's whole life, so labels no longer collide
  after the camera moves; it also keeps clear of the credit line and the safe margin.
- `examples/extras/audit-layout.js`, `audit-motion.js`, `audit-pixels.js`: scenes broken on purpose, one
  instance of every finding.

### Hand-drawn annotations
- `s.mark()` a pen loop, underline, cross or highlighter swipe on a place, an area or a label;
  `s.arrow()` a pen arrow with a note written at its tail; `s.measure()` a ruled line along the great
  circle with the true distance on it. Strokes have pen pressure and pen timing and a fixed, seeded shape.

### On the map
- `s.thrust()` the tapered arrow of campaign, migration and storm maps: it advances with its head whole,
  width in km. `s.daylight()` the night side of the Earth with a twilight gradient, on the globe and the
  flat map, moving as time runs (`timeAt`, `sunAt`, `isNight`).
- `s.pathText()` lettering along a path (a river's name flowing down the river, revealed with the drawing
  line) and `s.areaLabel()` spaced capitals across a region. Both are sized with the map, tilt in 2.5D and
  wrap the globe.
- `s.heat()` a heat surface that accumulates point by point with a zoom-invariant radius, and `s.hexbin()`
  hexagonal bins as flat cells or 2.5D columns rising in a wave (`bins`, `top(n)`, `heightOf`).

### Overlay
- `s.locator()` a locator inset: the country, continent or globe in hairlines with the camera's view marked,
  no box, hidden while the whole region is in view. `s.ramp()` the gradient legend of a choropleth or
  hexbin, with round ticks in the scene's locale and a caret that slides to a value.

### Camera
- `roll` and `fov` view keys; `follow(line, { bank })` and `path(keys, { bank })` roll into turns;
  `camera.dolly({ fov })` the dolly zoom; `camera.shake()` a seeded impact that returns exactly to rest;
  `camera.cut(view, { at })` a named hard cut whose first frame already has its map labels.

### Look
- `config.post`: `tiltShift` (a focus band on the map that follows the camera's pitch), `grade` (subtle
  named grades and split toning), `letterbox` (scope bars; text, scrims and credit stay inside the
  picture), `halation`. Unknown `post` keys now throw.
- `s.transition({ at, kind })`: `dip`, `wipe`, `iris`, `blur` over a camera cut.

### Examples
- `16-ponta-do-seixas` (annotations) · `17-dia-d` (thrust) · `18-solsticio` (daylight) ·
  `19-roraima-locator` (locator, ramp) · `20-velho-chico` (lettering) · `21-terremoto-turquia` (shake,
  banked follow, cut, dolly) · `22-recorde-altura` (tilt-shift, grade, letterbox, transition) ·
  `23-bares-sp` (heat, hexbin).

## 0.3.0 (unreleased)

More beautiful, more professional films in the same restrained style, that need far less on-screen text.

### Base map
- A quieter graphite map with a clear hierarchy: crisp coastlines with a soft shallow-water band,
  road widths by class with one casing pass (bridges lift off the water), city parks that read at
  street level while large reserves stay a faint tint, borders ranked country › state.
- Relief is texture on flat maps (strongest at regional scale, gone by street level); with `terrain`
  it is sculpted by a low key light and a soft fill.
- 2.5D skylines are toned by height, sit on contact shadows and fade in cleanly; distance dissolves
  into the background with a soft band of light above the horizon (`post.haze` on steep pitches).
- Fewer, clearly ranked labels: only the larger countries and cities when zoomed out, towns from 8.5,
  hoods and villages from 12, lakes 6–14, seas only once close enough.
- `post.bloom` is a two-octave glow that only thin bright strokes and points pass, not large fills.

### Elements
- Lines: the fresh stretch runs hot and cools (`heat`); colour gradients along a line
  (`color: [c1, c2, …]`); comet trails (`trail`); `line.flow()` pulses of light along a drawn line;
  `s.arcs()` many origin → destination flows, staggered, with ends that pop.
- Areas: the outline traces with a hot pen and the fill lifts as it lands; soft inner light on dark
  themes (`inner`); `area.flash()`; `s.choropleth()` (linear/sqrt/log scales, reveal order, seams);
  `s.ripple()` waves and rings to a real radius in km.
- Points land with a white-hot flash that cools; `decay` dims them after landing so "now" reads
  against "before"; per-point `pulse`; `s.bars()` 2.5D columns by value (`heights` for stem pins).

### Overlay
- Wordless devices: `s.ping()` sonar rings, `s.spotlight()` an iris that closes on a place, an area
  or a drawing line, pin `kind: 'num'` numbered stops.
- Journey and measure: `s.routebar()` a strip with stop ticks that fills with the line,
  `s.profile()` an elevation/value sparkline, `s.scalebar()` a true scale (and north needle).
- `counter({ roll: true })` odometer digits; movers with cast shadow and halo (`shadow`, `halo`).

### Camera
- `camera.crane()` descend, tilt up into 2.5D and swing round; `camera.path()` one continuous move
  through several views (`linger`, `smooth`); `camera.track()` keeps growing lines framed;
  `camera.breathe()` seeded hand-held life under holds; `offset: [x, y]` for off-centre framing.
- Moves that overlap hand over from the live state (relative moves add on top), and changes of
  speed between moves are spread over ±0.5 s (`camera.smooth()`); `glide` (minimum-jerk) is the
  default ease and `smooth` its symmetric twin.
- `follow` turns before the road does (`lag`), leads in the direction of travel (`ahead`) and can
  pull back when the head is fast (`pullBack`); long flies dip toward top-down mid-air (`dip`).

### Recipes
- Every recipe was re-choreographed with the above, and uses fewer words:
  - `route`: an establishing hold, then a crane onto the start; city follow pulls back when fast;
    journeys with 3+ stops get a journey strip with each stop's km instead of km labels on the map
    (`strip`); rings on arrival; the finished route keeps flowing while the camera holds.
  - `flight`: follow zoom per leg (short hops no longer show the whole globe); rings on each landing;
    ends on the whole trip, still flowing, when it fits one view.
  - `tour`: a crane onto the first stop, slower flights between stops with the turn carried through
    each hold; the counter carries the number, the pin only the name; the final shot shows values as
    rising columns topped by their pins (`bars`); the title bookends the film.
  - `zoom`: step captions arrive as the camera reaches each place's scale (looked up from its
    outline); the orbit starts before the descent lands; the light closes on the place, whose
    outline traces itself (parks, districts) or which gets rings (buildings, points).
  - `highlight`: frames the main body of each place (French Guiana no longer pulls the EU out to the
    whole world); small newcomers get sonar rings; hand-held life under the static frame.
  - `pois`: fewer rings (every landing still flashes); the light closes on the densest spot, then the
    camera cranes down into it.
  - `orbit`: opens looking down while the city rises, cranes into the tilt and carries the swing
    into the orbit.
  - `events`: each event flares and settles (`decay`), only the bigger half rings, the biggest get
    sonar pings (`top`); sparse data gets larger dots and names.
  - `compare`: routes race at one speed, so the shorter one visibly arrives first (`race: false` for
    one after another); rings in each route's colour on arrival; light keeps travelling each route at
    the same speed during the hold.
- New optional brief keys: `route.strip`, `tour.bars`, `events.top`, `compare.race`. Existing briefs
  work unchanged.
- `templates/scene.js` (`bamba new`) demonstrates the new defaults: `breathe`, `track`, `ping`, `flow`,
  rolling counter.

## 0.2.0

### Fewer tokens per video
- **Recipes and briefs.** Nine recipes (`route`, `flight`, `tour`, `zoom`, `highlight`, `pois`,
  `orbit`, `events`, `compare`) turn a few lines of JSON into a complete, art-directed video.
  `bamba recipes`, `bamba brief <recipe> [name]`, `bamba eject <brief.json>`; inside a scene file,
  `await s.recipe({ … })`.
- **`bamba check`.** A text report instead of an image: text that leaves the frame or overlaps,
  labels under on-screen text, pins that appear off-camera, lines drawn outside the shot, what each
  place name was geocoded to, and the timeline. `bamba sheet` prints the same list.
- **Smarter contact sheet.** Frames are the moments where something has just arrived, not evenly
  spaced ones, and the sheet is 1568 px wide (the size vision models keep).
- **Automatic label placement.** Pins created without `side` take the side that collides least
  with other labels, on-screen text and the frame edge.
- **Docs in two tiers.** `AGENTS.md` is the short guide; `docs/API.md` is the reference, printable by
  topic with `bamba help <topic>`.

### Faster rendering
- Frames are composed in one canvas (Chrome's HTML-in-canvas) and read back from the GPU as
  YUV 4:2:0 (BT.709), then streamed raw into the encoder: no screenshots, no PNG encode/decode, no
  CPU colour conversion. Browsers without the API fall back to screenshots.
- The map is drawn once per frame (MapLibre's own animation-frame renders are suppressed, and the
  frame is complete as soon as one draw finds everything loaded).
- Line reveals are a colour ramp along the line (a paint change) rather than new geometry per frame.
- Idle workers steal half of the busiest worker's remaining frames; the default worker count follows
  free video memory.
- Colour conversion to YUV now uses the BT.709 matrix the files are tagged with.
- Measured on the ten examples (RTX 3070, idle GPU): 329.7 s → 134.3 s in total, 2.45× faster, with the
  same encoder settings. The encoder is now the limit.

### Looks
- Contact shadows under 2.5D buildings; a light filament and a lit tip on drawing lines; bloom on
  dark themes (`post.bloom`); outlines that trace themselves before the fill arrives (`area` `in: 'draw'`);
  a follow camera that looks ahead (`ahead`); one ripple as a pin lands.
- Optional motion blur (`bamba render --blur 8`, experimental) and fades from/to the background (`config.fade`).

### API additions
`s.configure()`, `s.brief()`, `s.recipe()`, `line.timeAt()`, `line.kmAt()`, `camera.follow({ ahead })`,
`area({ in })`, `line({ core, head })`, pin `textSize`, `config.fade`, `post.bloom`.

## 0.1.0

First release: scene runtime, GPU renderer, data tools, ten example scenes.
