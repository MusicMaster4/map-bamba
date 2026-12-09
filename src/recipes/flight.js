// recipe: flight — great-circle legs between cities on a shaded globe, with a plane and a distance counter.
export const about = 'Flight across the globe along great circles; several stops become several legs. Ends on the whole trip when it fits one view.';
export const params = {
  stops: 'REQUIRED. 2+ places: "city" or [lng, lat]',
  names: 'labels for the stops, same order as stops (default: first part of each query)',
  subs: 'second line per stop, e.g. airport codes',
  title: 'caption shown at the start', sub: 'second line under the title',
  label: 'small text under the distance counter',
};
export const example = { recipe: 'flight', stops: ['São Paulo', 'Lisbon', 'Tokyo'], subs: ['GRU', 'LIS', 'NRT'], title: 'São Paulo → Lisboa → Tóquio', lang: 'pt', accent: 'amber' };

export default async (s, P) => {
  const D = P.duration ?? 20;
  s.brief(P, { globe: true, graticule: true, labels: { countries: true, water: true }, roads: false, rail: false });
  const stops = await s.geocode(P.stops);
  const names = P.names || P.stops.map((x, i) => (typeof x === 'string' ? x.split(',')[0] : stops[i].name || ''));
  const legs = stops.slice(1).map((b, i) => s.line(s.arc(stops[i], b), { width: 3.5, glow: 1 }));
  const total = legs.reduce((a, l) => a + l.km, 0);
  // can the whole trip be seen at once at the end? (not when it spans more than about a third of the globe)
  const span = Math.max(...stops.flatMap((a) => stops.map((b) => s.geo.haversine(a, b))));
  const whole = span < 8500;

  // each leg gets air time in proportion to its length; a short pause on the ground between legs
  const t0 = D * 0.11, t1 = D * (whole ? 0.76 : 0.8), pause = legs.length > 1 ? Math.min(0.8, (t1 - t0) * 0.06) : 0;
  const air = t1 - t0 - pause * (legs.length - 1);
  let t = t0;
  // follow zoom per leg: the leg spans about half the frame (a globe for intercontinental legs, a country for short hops)
  const zoomFor = (km) => Math.max(2.6, Math.min(6.5, Math.log2((s.width * 0.5 * 40075) / (512 * Math.max(1, km)))));
  // a slow descent onto the departure while it is named
  const z0 = Math.min(5.5, zoomFor(legs[0].km) + 1);
  s.camera.set({ center: stops[0], zoom: z0 - 0.5 });
  s.camera.to({ zoom: z0 }, { at: 0, dur: t0 + 0.6, ease: 'linear' });
  s.camera.breathe({ at: 0, dur: t0 + 1 });
  s.pin(stops[0], names[0], { at: 0.5, sub: P.subs?.[0] });
  legs.forEach((leg, i) => {
    const dur = (air * leg.km) / total;
    leg.draw({ at: t, dur });
    s.camera.follow(leg, { zoom: zoomFor(leg.km), settle: Math.min(4, dur * 0.6) });
    s.mover(leg, { icon: 'plane', size: 44, end: t + dur + 0.1 });
    s.pin(stops[i + 1], names[i + 1], { at: t + dur - 0.5, sub: P.subs?.[i + 1], side: 'left' });
    s.ping(stops[i + 1], { at: t + dur - 0.1, count: 2, size: 120 });
    t += dur + pause;
  });
  if (whole) {
    // pull back to the whole trip; light keeps flying the legs while the camera holds
    s.camera.to({ fit: legs, padding: { top: 170, bottom: 200, left: 220, right: 380 } }, { at: t1 + 0.2, dur: Math.min(3.2, D - t1 - 1) });
    legs.forEach((leg) => leg.flow({ at: t1 + 1.4, count: 1, dur: Math.max(1.8, 3 * (leg.km / total) * legs.length), dim: 0.8, opacity: 0.6 }));
    s.camera.breathe({ at: t1 + 2.6, seed: 2 });
  } else s.camera.to({ zoom: '+0.6' }, { at: t1 + 0.2, dur: D - t1 - 0.2, ease: 'outCubic' });

  if (P.title) s.caption(P.title, { at: 0.5, end: t0 + 2.2, sub: P.sub });
  s.ticker({ value: (time) => legs.reduce((a, l) => a + l.km * l.progress(time), 0), unit: 'km', at: t0, pos: 'br', label: P.label, roll: true });
  return { legs, stops };
};
