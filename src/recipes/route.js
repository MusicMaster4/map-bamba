// recipe: route — A → B (→ C …) along real roads, drawn as it is travelled.
// Short trips become a 2.5D follow shot through the city; long journeys follow the line with a journey
// strip of the stops under the shot; `terrain: true` turns it into a mountain climb with an orbiting camera.
export const about = 'A → B (→ C…) along real roads. City trip = 2.5D follow shot; long journey = stop pins + journey strip with km; terrain:true = mountain climb.';
export const params = {
  stops: 'REQUIRED. 2+ places: "address" or [lng, lat]',
  names: 'labels for the stops, same order as stops (default: first part of each address)',
  profile: '"car" (default) | "bike" | "foot"',
  terrain: 'true for mountain roads (3D relief, orbiting camera)',
  title: 'caption shown at the start', sub: 'second line under the title',
  label: 'small text under the distance counter',
  strip: 'journey strip of the stops with their km under the shot: true | false (default: on for journeys with 3+ stops)',
};
export const example = { recipe: 'route', stops: ['Praça de Boa Viagem, Recife', 'Praça de Casa Forte, Recife'], title: 'De Boa Viagem a Casa Forte', sub: 'Recife, Pernambuco', lang: 'pt' };

export default async (s, P) => {
  const D = P.duration ?? 20;
  const route = await s.route(P.stops, { profile: P.profile || 'car' });
  const km = route.km, city = km < 30 && !P.terrain, journey = km >= 30 && !P.terrain;
  s.brief(P, {
    buildings: city ? '3d' : '2d', terrain: P.terrain ? 1.4 : false, hillshade: P.terrain ? 0.6 : true, rail: false, roads: km < 400,
    labels: city ? 'all' : P.terrain ? { cities: true } : { countries: true, states: true, cities: true, water: true },
  });
  const stops = route.stops, first = stops[0], last = stops.at(-1);
  const names = P.names || P.stops.map((x, i) => (typeof x === 'string' ? x.split(',')[0] : stops[i].name || ''));
  const t0 = D * 0.22, t1 = D * 0.8;
  const frame = { top: 200, bottom: 240, left: 200, right: 200 };
  const strip = journey && (P.strip ?? stops.length >= 3);

  const line = s.line(route, { width: city ? 6 : 5, glow: 0.8 });
  line.draw({ at: t0, dur: t1 - t0, ease: journey ? 'linear' : 'inOutSine' });
  s.mover(line, { icon: P.terrain ? 'dot' : 'arrow', size: P.terrain ? 24 : 32, color: P.terrain ? s.c.paper : s.c.fg });

  // opening: the whole trip, held with a little hand-held life, then a crane down onto the start
  s.camera.set({ fit: route, padding: frame });
  s.camera.breathe({ at: 0, dur: t0 + 1 });
  if (P.terrain) {
    // descend and tilt into the relief, then circle the whole climb with the momentum of the crane
    s.camera.crane({ fit: route, padding: 150, zoomOffset: 0.45, pitch: 64, bearing: 40 }, { at: D * 0.07, dur: t0 - D * 0.07 + 1 });
    s.camera.orbit({ at: t0, dur: D - t0, by: -64, ease: 'inOutSine' });
  } else {
    // width of ground the follow shot shows: a city block view, or about a fifth of a long journey
    const lat = (first[1] * Math.PI) / 180;
    const zoom = city ? 15.4 : Math.min(13, Math.log2((1920 * 156.543 * Math.cos(lat)) / Math.max(km / 3, 6)));
    // the city follow turns the map with the road: land the crane already facing the first stretch
    const heading = s.geo.bearing(first, line.metric.at(Math.min(0.08, 0.5 / km)));
    s.camera.crane({ center: first, zoom, pitch: city ? 58 : 46, bearing: city ? heading : -8 }, { at: D * 0.1, dur: t0 - D * 0.1 + 1.1 });
    s.camera.follow(line, { zoom, pitch: city ? 58 : 46, ...(city ? { bearing: 'auto', pullBack: 0.5 } : { ahead: 0.1 }) });
    s.camera.to({ fit: route, padding: frame, pitch: 0, bearing: 0 }, { at: t1 + 0.2, dur: D * 0.14 });
    s.camera.breathe({ at: t1 + 0.2 + D * 0.1, seed: 2 });
  }

  // stops: ends are on screen from the opening shot, the rest land as the line reaches them
  stops.forEach((p, i) => {
    const end = i === 0 || i === stops.length - 1;
    const at = i === 0 ? 0.6 : end && !journey ? 0.9 : Math.max(t0, line.timeAt(p) - (journey ? 0.7 : 0.2)); // a beat before the line gets there
    const kmHere = Math.round(line.kmAt(p));
    if (i === stops.length - 1 && journey) s.pin(p, names[i], { at: 0.9, end: D * 0.1 + 0.6, kind: 'ring', color: s.c.paper });
    // with the strip, the distances live there and the map only names the places
    s.pin(p, names[i], { at, kind: P.terrain ? 'stem' : end ? 'ring' : 'dot', ...(end || journey ? { color: s.c.paper } : {}), ...(journey && i > 0 && !strip ? { sub: `km ${kmHere}` } : {}) });
  });
  s.ping(last, { at: t1 - 0.15, size: city ? 170 : 130 });
  // the finished route stays alive while the camera holds on it
  line.flow({ at: t1 + 0.8, count: 3, dur: Math.max(2.2, D * 0.13), dim: 0.7, opacity: 0.55 });

  // the strip's distances are written like the counter's, so its last tick and the final count agree
  const nf = new Intl.NumberFormat(s.cfg.locale, { maximumFractionDigits: km < 100 ? 1 : 0 });
  if (strip) s.routebar(line, { stops: stops.map((p, i) => ({ at: p, sub: i ? `${nf.format(i === stops.length - 1 ? km : line.kmAt(p))} km` : '' })), at: t0 - 0.4, width: Math.min(1000, s.width - 640) });
  if (P.title) s.caption(P.title, { at: 0.5, end: t0 - 0.3, sub: P.sub });
  s.counter({ follow: line, to: km, unit: 'km', decimals: km < 100 ? 1 : 0, at: t0, pos: 'br', label: P.label, roll: true });
  return { route, line };
};
