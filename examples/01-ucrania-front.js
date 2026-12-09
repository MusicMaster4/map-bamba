// Série temporal real: a linha de frente na Ucrânia a cada 10 dias desde abril de 2022 (DeepStateMap).
// The camera starts on the whole country and closes in on the front as the war settles there; the turning
// points are marked on the map itself (a ping in the colour of who took the place) instead of on a timeline.
export const config = { duration: 20, labels: { countries: true, cities: true, water: true }, roads: false, lang: 'pt', locale: 'pt-BR', credit: 'Dados: DeepStateMap' };

const T0 = 2.4, T1 = 17.4, UKRAINE_KM2 = 603550;
const EVENTS = [ // [lng, lat] of the city; `who` = the colour of the side that took it
  { p: [32.6169, 46.6354], name: 'Kherson', d: '2022-11-11', sub: 'retomada · nov. 2022', who: 'ice', side: 'left' },
  { p: [38.0004, 48.5956], name: 'Bakhmut', d: '2023-05-20', sub: 'mai. 2023', who: 'signal', side: 'top' },
  { p: [37.7425, 48.1394], name: 'Avdiivka', d: '2024-02-17', sub: 'fev. 2024', who: 'signal', side: 'left' },
];

export default async (s) => {
  const d = await s.load('./data/ukraine.json');
  const multi = (ids) => ({ type: 'MultiPolygon', coordinates: ids.map((i) => d.pool[i]) });
  const from = +new Date(d.frames[0].d), to = +new Date(d.frames.at(-1).d);
  const when = (date) => T0 + ((+new Date(date) - from) / (to - from)) * (T1 - T0);
  const pre = { type: 'MultiPolygon', coordinates: d.pre2022 };
  const preKm2 = s.geo.area(pre);
  const frames = d.frames.map((f) => ({ at: when(f.d), occ: multi(f.occ), lib: multi(f.lib), km2: preKm2 + s.geo.area(multi(f.occ)) }));
  const [ukraine] = await s.countries('UA');

  // whole country → lean toward the south while Kherson is the story → settle on the eastern front, tilted a little
  s.camera.set({ fit: ukraine, padding: { top: 150, bottom: 170, left: 120, right: 120 } });
  s.camera.path([
    { center: [33.6, 48.0], zoom: 5.95 },
    { center: [35.9, 48.1], zoom: 6.3, pitch: 14 },
    { center: [35.9, 48.0], zoom: 6.5, pitch: 22, bearing: -4, offset: [0.05, 0.02] },
  ], { at: 3.2, dur: 13.5, linger: 0.3 });
  s.camera.breathe({ amount: 0.8 });

  s.area(ukraine, { color: s.c.paper, fill: 0.035, strokeWidth: 1.6, strokeOpacity: 0.55, at: 0.2, dur: 1.6 });
  s.area(pre, { color: s.c.signal, fill: 0.1, hatch: { spacing: 6, width: 1.2, opacity: 0.5 }, strokeWidth: 1, strokeOpacity: 0.6, at: 1.0 });
  s.area(frames[0].lib, { color: s.c.ice, fill: 0.2, strokeWidth: 0.8, strokeOpacity: 0.5, at: 1.6, in: 'fade' }).frames(frames.map((f) => ({ at: f.at, data: f.lib })));
  s.area(frames[0].occ, { color: s.c.signal, fill: 0.5, strokeWidth: 1.5, glow: 0.7, at: 1.6, in: 'fade' }).frames(frames.map((f) => ({ at: f.at, data: f.occ })));

  for (const e of EVENTS) {
    const at = when(e.d);
    s.ping(e.p, { at, color: s.c[e.who], count: 3, size: 170 });
    s.pin(e.p, e.name, { at: at + 0.2, end: at + 1.9, kind: 'none', sub: e.sub, side: e.side, color: s.c[e.who] });
  }

  s.date({ from, to, at: T0, dur: T1 - T0, pos: 'tl', size: 84, format: { month: 'short', year: 'numeric' } });
  s.ticker({
    value: (t) => (frames.findLast((f) => f.at <= t) ?? frames[0]).km2 / UKRAINE_KM2 * 100,
    decimals: 1, unit: '%', label: 'do território sob ocupação', at: 1.8, pos: 'tr', size: 84,
  });
  s.legend([
    { color: s.c.signal, label: 'Ocupado desde 2022', kind: 'fill' },
    { color: s.c.signal, label: 'Ocupado antes de 2022', kind: 'hatch' },
    { color: s.c.ice, label: 'Retomado pela Ucrânia', kind: 'fill' },
  ], { at: 1.4, pos: 'bl' });
};
