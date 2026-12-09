// recipe: tour — the camera visits several places in turn (stadiums, museums, branches, landmarks…),
// lingering on each with its name and an optional number, then pulls back to show them all — with values,
// as columns rising by value, so the comparison is seen rather than read.
export const about = 'The camera visits several places one after another in 2.5D, names each (optionally with a number), then shows them all (values as columns).';
export const params = {
  stops: 'REQUIRED. [{ q: "place, city" | at: [lng, lat], name, sub, value }] in visiting order (value = a number counted up while there)',
  unit: 'word after each value, e.g. "lugares"',
  total: 'label for the sum of the values on the final shot (omit to hide the sum)',
  zoom: 'how close to get to each stop, default 15.8',
  bars: 'final shot shows the values as 2.5D columns: true (default when stops have values) | false',
  title: 'caption', sub: 'second line under the title',
};
export const example = { recipe: 'tour', title: 'Os três grandes estádios de São Paulo', unit: 'lugares', total: 'somados', lang: 'pt',
  stops: [{ q: 'Estádio do Morumbi, São Paulo', name: 'Morumbi', value: 66795 }, { q: 'Allianz Parque, São Paulo', name: 'Allianz Parque', value: 43713 }, { q: 'Neo Química Arena, São Paulo', name: 'Neo Química Arena', value: 49205 }] };

export default async (s, P) => {
  const D = P.duration ?? 20;
  if (!Array.isArray(P.stops) || P.stops.length < 2) throw new Error('tour: pass stops: [{ q | at, name, sub, value }, …] (2 or more)');
  s.brief(P, { buildings: '3d' });
  const stops = [];
  for (const st of P.stops) stops.push({ ...st, p: st.at || (await s.geocode(st.q)) });
  const all = stops.map((st) => st.p), frame = { top: 230, bottom: 260, left: 260, right: 260 };
  const fmt = new Intl.NumberFormat(s.cfg.locale);
  const valued = stops.filter((st) => typeof st.value === 'number');
  const bars = (P.bars ?? true) && valued.length >= 2;
  const zoom = P.zoom ?? 15.8;

  // establishing shot → a crane down onto the first stop → flights between the others → everything at once
  s.camera.set({ fit: all, padding: frame });
  const t0 = D * 0.07, back = D - Math.max(4.4, D * 0.24), slot = (back - t0) / stops.length;
  const travel = Math.min(slot * 0.64, 4.5);
  s.camera.breathe({ at: 0, dur: t0 + 1.2 });
  stops.forEach((st, i) => {
    const from = t0 + i * slot, leave = from + slot;
    const view = { center: st.p, zoom, pitch: 58, bearing: i % 2 ? 22 : -24, offset: [-0.06, 0.04] };
    if (i === 0) s.camera.crane(view, { at: from, dur: travel * 1.1 });
    else s.camera.to(view, { at: from, dur: travel });
    // glide lands early: the stop is framed about 0.8 s before the move ends, so the name comes in then
    const arrive = from + travel * (i === 0 ? 0.88 : 0.82);
    // keep turning slowly through the hold; the next flight takes over with this momentum
    s.camera.to({ zoom: '+0.12', bearing: i % 2 ? '-9' : '+9' }, { at: arrive - 0.6, dur: leave - arrive + 1.2, ease: 'linear' });
    const hasValue = typeof st.value === 'number';
    // the counter carries the number while we are there, so the pin only names the place
    const sub = st.sub ?? (hasValue && !bars ? `${fmt.format(st.value)}${P.unit ? ' ' + P.unit : ''}` : undefined);
    s.pin(st.p, st.name || st.p.name, { at: arrive - 0.4, kind: 'stem', alt: 40, sub, textSize: 28, ...(bars ? { end: back + 0.3 } : {}) });
    if (hasValue) s.counter({ to: st.value, unit: P.unit, at: arrive - 0.3, dur: Math.min(1.4, slot * 0.3), end: leave - 0.2, pos: 'br', roll: true });
  });

  const pull = Math.min(3, D - back - 1.2);
  if (bars) {
    // tilted overview: the columns rise by value, each topped by its name and number
    s.camera.to({ fit: all, padding: frame, zoomOffset: -0.3, pitch: 50, bearing: -14 }, { at: back, dur: pull });
    s.camera.to({ bearing: '+8', zoom: '+0.08' }, { at: back + pull - 0.8, dur: D - back - pull + 0.8, ease: 'linear' });
    // squat drums rather than needles: a tenth of the spread tall, a thirtieth wide
    const spread = Math.max(1, ...all.flatMap((a) => all.map((b) => s.geo.haversine(a, b))));
    const b = s.bars(valued.map((st) => ({ lng: st.p[0], lat: st.p[1], value: st.value })), { value: 'value', at: back + pull * 0.55, stagger: 0.22, shape: 'round', max: spread * 1000 * 0.1, size: spread * 0.035 });
    valued.forEach((st, i) => s.pin(st.p, st.name || st.p.name, { at: back + pull * 0.55 + i * 0.22 + 0.3, kind: 'stem', stem: 30, alt: b.heights[i], altGrow: true, color: s.c.paper, sub: `${fmt.format(st.value)}${P.unit ? ' ' + P.unit : ''}` }));
  } else {
    s.camera.to({ fit: all, padding: frame, pitch: 0, bearing: 0 }, { at: back, dur: pull });
    s.camera.breathe({ at: back + pull - 0.5, seed: 3 });
  }
  const sum = stops.reduce((a, st) => a + (st.value || 0), 0);
  if (P.total && sum) s.counter({ to: sum, unit: P.unit, label: P.total, at: back + pull * 0.6, dur: 1.4, pos: 'br', roll: true });
  // the title bookends the film: over the establishing shot, and again over the final one
  if (P.title) {
    s.caption(P.title, { at: 0.4, sub: P.sub, end: t0 + travel * 0.75 });
    s.caption(P.title, { at: back + pull * 0.4, sub: P.sub });
  }
  return { stops };
};
