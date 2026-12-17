# map-bamba — guide for AI agents

You turn a short request ("a 20 s video of the route from A to B") into a finished 1080p map video
on real map data. **Start with a recipe**: a brief of a few JSON lines is a complete, art-directed
video. Write scene code only when no recipe fits.

## 1 · The fast path: a brief

```bash
node bin/bamba.js brief route my-video      # writes scenes/my-video.json from the recipe's example
# edit the JSON (it is the whole video), then:
node bin/bamba.js check  scenes/my-video.json    # text report: problems + timeline. No image to read.
node bin/bamba.js render scenes/my-video.json    # → out/my-video.mp4
```

| recipe | makes | the keys that matter |
|---|---|---|
| `route` | A → B (→ C…) on real roads. City trip: crane into a 2.5D follow shot. Long journey: stop pins + a journey strip with each stop's km. | `stops: ["address" \| [lng,lat], …]`, `names`, `profile: car\|bike\|foot`, `terrain: true` for mountain roads, `strip` |
| `flight` | great-circle legs on a globe, plane, km counter; ends on the whole trip when it fits one view | `stops: ["city", …]`, `names`, `subs` (e.g. airport codes) |
| `tour` | the camera visits several places in 2.5D, naming each; ends on all of them, values as rising columns | `stops: [{ q: "place, city", name, sub, value }]`, `unit`, `total`, `bars` |
| `zoom` | one continuous zoom from space to a place; each step caption comes in at its own scale | `to: "place"`, `steps: ["Terra", "Brasil", …]` |
| `highlight` | countries / regions lighting up group by group (small ones get sonar rings) | `groups: [{ label, places: ["BR", "Bavaria, Germany", …] }]`, `unit` |
| `pois` | every real café / museum / station in an area, counted; light closes on the densest spot, crane down to read names | `area: "Le Marais, Paris"`, `tags: "amenity=cafe"`, `unit` |
| `orbit` | crane down over a rising 2.5D skyline, then orbit it, buildings labelled at roof height | `center`, `landmarks: [{ q, name, height, sub }]` |
| `events` | dated points appearing in time; each flares then settles, the biggest get rings | `data: url \| [...]`, `fields: { time, size }`, `unit`, `top` |
| `compare` | 2–3 routes between the same ends racing at one speed (the shorter arrives first), each with its km | `routes: [{ label, stops \| arc \| path }]`, `race: false` = one after another |

Every brief also takes `title`, `sub`, `lang` (`"pt"`, `"en"`, …: map labels + number format),
`accent` (`signal amber ice mint rose violet` or `#hex`), `theme` (`ink paper night blueprint`), `bg`,
`duration`, `size` (`"vertical"`, `"square"`), `credit`. `bamba brief <recipe>` prints every key.
`names` / `subs` follow the order of `stops`.

```json
{ "recipe": "route", "stops": ["Praça de Boa Viagem, Recife", "Praça de Casa Forte, Recife"],
  "title": "De Boa Viagem a Casa Forte", "sub": "Recife, Pernambuco", "lang": "pt" }
```

Write on-screen text in the viewer's language and pass real names: `names`, `title`, `sub`, `unit`.

## 2 · Checking without spending tokens

1. `bamba check <scene>` — always. It reports, by level, what is wrong and what to do about it:
   `error` (broken on screen: text or a label cut by the frame, an element that never shows),
   `warn` (a viewer would notice: labels overlapping — also after the camera moves —, a camera move too
   fast to follow or a jolt between moves, a frozen frame, text gone before it can be read) and `hint`
   (taste: no hold at the end, crowded entrances, dead air). It also prints what each place name was
   resolved to and the timeline. Fix errors and warnings, read the hints. `--strict` exits 2 on any
   error or warning; `--json` for scripts.
   `bamba check <scene> --deep` once the plain check is clean: it renders a few small frames and
   measures them — text that is hard to read against what is behind it, text on the scene's own lines,
   empty frames, anything that pops in without an entrance (3–10 s more).
2. `bamba sheet <scene>` — once, when you want to *see* it: 9 key moments in one 1568 px image
   (`--times 3,9.5` to choose). It prints the same problem list.
3. `bamba still <scene> -t 7.5` — only to judge small text or one detail at full resolution.
4. `bamba render <scene>` — when check is clean. Typically 10–30 s for a 20 s video (longer if the GPU is busy).

A wrong key, preset or recipe name fails at once and prints the valid ones. Tiles and data are
cached in `.bamba-cache/`, so only the first run of a scene needs the network.

## 3 · When no recipe fits

- **Close to a recipe?** `bamba eject scenes/my-video.json` turns the brief into an ordinary scene
  file (the recipe's own code with your values); change only what you need.
- **Recipe plus extras?** In a scene file: `const { line } = await s.recipe({ recipe: 'route', stops: [...] })`,
  then add your own `s.pin(…)`, `s.note(…)`.
- **Something new?** `bamba new my-scene`, then read only the API you need:
  `bamba help camera` · `line` · `area` · `points` · `pins` · `text` · `data` · `config` · `design`
  (or the whole reference, `docs/API.md`). `examples/` has complete scenes; `examples/briefs/` one brief per recipe.

**Say it without words.** A graphic device usually beats a caption:
`s.ping(p)` "here / it happened" · `s.spotlight(p)` "look at this" · `s.routebar(line, { stops })` journey
progress with stop ticks and km · `line.flow()` a finished route that stays alive · `s.bars(items, { value })`
values as 2.5D columns · `s.choropleth()` values as colour · `s.ripple(p, { radius })` a real radius ·
`counter({ roll: true })`. Camera: `crane` for openings and reveals, `breathe()` under every hold, `path` for one
continuous move through several views, `track(line)` keeps a growing line framed, `offset: [-0.17, 0]` for thirds.

**The hand-made layer** (each has an example in `examples/16…23`; `bamba help <topic>`):
`s.mark(pin)` a pen loop / underline / cross, `s.arrow({ offset }, pin, { label })` a pen arrow with a note,
`s.measure(a, b)` a ruled line with the true distance (`annotations`) · `s.thrust(path)` the tapered arrow of
an advance, a migration, a storm · `s.daylight({ from, to })` the night side of the Earth as time runs (`thrust`) ·
`s.pathText(line, 'Rio …')` a name set along its river or road, `s.areaLabel(place, 'Bahia')` spaced capitals
across a region (`lettering`) · `s.heat(points)` and `s.hexbin(points, { height })` for "where is it dense?"
(`density`) · `s.locator()` a small "where in the world" inset, `s.ramp(choropleth)` the legend of a colour
scale (`locator`) · camera `follow(line, { bank })`, `dolly({ fov })`, `shake()`, `cut(view)` (`camera`) ·
`post: { tiltShift, grade, letterbox }` and `s.transition({ at, kind: 'dip' })` over a cut (`look`).
One or two of these per film, where they say something: a film with six arrows is slop.

```js
// scenes/my-scene.js — the shape of every scene file
export const config = { duration: 20, buildings: '3d', lang: 'pt', locale: 'pt-BR' };
export default async (s) => {
  const a = await s.geocode('Marco Zero, Recife');              // real data, cached
  s.camera.set({ center: a, zoom: 12.5 });
  s.camera.crane({ zoom: 15.6, pitch: 55 }, { at: 0.5, dur: 4 }); // everything is declared with `at` (seconds)
  s.camera.breathe();                                            // hand-held life, so no frame is frozen
  s.pin(a, 'Marco Zero', { at: 2, sub: 'Recife Antigo' });      // label side is chosen automatically
  s.caption('Onde a cidade começou', { at: 1 });
};
```

## 4 · Taste (what recipes already do, and custom scenes must)

The map is the hero: no title cards, no eyebrow-over-headline, no boxes or emoji. Small text in a
corner, one accent colour, real numbers instead of adjectives, a device instead of a sentence where
one says it, a camera that never fully stops (`breathe` under holds; start the next move before the
last one lands), and a 2 s hold at the end. `bamba help design` has the full list.
