// recipe: highlight — countries or regions lighting up group by group (a choropleth that tells a story).
export const about = 'Countries / regions light up group by group: memberships, alliances, expansions, rankings. Small newcomers get sonar rings so they are not missed.';
export const params = {
  groups: 'REQUIRED. [{ label, places: ["BR", "Argentina", "Bavaria, Germany", …], color? }] in order of appearance',
  title: 'caption', sub: 'second line under the title',
  unit: 'word after the running count, e.g. "países"',
  theme: '"ink" (default) | "paper" | "night"',
};
export const example = { recipe: 'highlight', title: 'Mercosul', unit: 'países', lang: 'pt', groups: [{ label: '1991', places: ['BR', 'AR', 'UY', 'PY'] }, { label: '2012', places: ['VE'] }, { label: '2024', places: ['BO'] }] };

export default async (s, P) => {
  const D = P.duration ?? 20;
  if (!Array.isArray(P.groups) || !P.groups.length) throw new Error('highlight: pass groups: [{ label, places: [...] }]');
  s.brief(P, { labels: { countries: true }, roads: false, rail: false });
  // a place is a country (ISO code or name, from the bundled outlines) or anything Nominatim can outline
  const outline = async (q) => { try { return (await s.countries(q))[0]; } catch { return (await s.place(q)).geojson; } };
  const groups = [];
  for (const g of P.groups) groups.push({ ...g, shapes: await Promise.all(g.places.map(outline)) });
  const all = groups.flatMap((g) => g.shapes);

  // frame the main body of each place: far-flung small parts (French Guiana, the Azores, Svalbard…) still light
  // up, but do not pull the camera out to the whole world
  const parts = (f) => { const g = f.geometry || f; return g.type === 'MultiPolygon' ? g.coordinates.map((c) => ({ type: 'Polygon', coordinates: c })) : [g]; };
  const main = (f) => { const ps = parts(f), big = Math.max(...ps.map((p) => s.geo.area(p))); return ps.filter((p) => s.geo.area(p) >= big * 0.2); };
  const frame = all.flatMap(main);
  s.camera.set({ fit: frame, padding: { top: 150, bottom: 190, left: 300, right: 300 } });
  s.camera.drift({ at: 0, dur: D, zoom: '+0.1' });
  s.camera.breathe();

  // how big a shape is next to the whole picture: small ones (Malta, Luxembourg…) get sonar rings as they land
  const bb = s.geo.bbox(frame), midLat = ((bb[1] + bb[3]) / 2) * (Math.PI / 180);
  const frameKm2 = Math.max(1, (bb[2] - bb[0]) * 111 * Math.cos(midLat) * (bb[3] - bb[1]) * 111);
  const heart = (f) => s.geo.centroid(parts(f).reduce((a, b) => (s.geo.area(b) > s.geo.area(a) ? b : a))); // centre of the largest part

  // newcomers arrive at full strength and settle to a quieter fill of the same colour when the next group lands
  const t0 = D * 0.09, step = (D * 0.74) / groups.length, settled = { fill: 0.24, strokeOpacity: 0.55 };
  groups.forEach((g, i) => {
    const at = t0 + i * step, next = i < groups.length - 1 ? at + step : null;
    g.shapes.forEach((f, j) => {
      s.area(f, { color: g.color || s.c.accent, fill: 0.62, strokeWidth: 1.4, at, dur: Math.min(1.5, step * 0.8), ...(next && !g.color ? { end: next - 0.3, outDur: 0.6 } : {}) });
      if (next && !g.color) s.area(f, { ...settled, strokeWidth: 1.1, in: 'fade', at: next - 0.3, dur: 0.6 });
      if (main(f).reduce((a, p) => a + s.geo.area(p), 0) < frameKm2 * 0.0025) s.ping(heart(f), { at: at + 0.25 + j * 0.08, count: 2, size: 110, color: g.color || s.c.accent });
    });
  });
  const reached = (t) => groups.filter((_, i) => t >= t0 + i * step);
  if (groups.some((g) => g.label)) s.ticker({ value: (t) => String(reached(t).at(-1)?.label ?? groups[0].label ?? ''), at: t0 - 0.4, pos: 'tl', size: 110 });
  s.ticker({ value: (t) => reached(t).reduce((n, g) => n + g.shapes.length, 0), at: t0, pos: 'br', unit: P.unit, roll: true });
  if (P.title) s.caption(P.title, { at: 0.5, sub: P.sub });
  return { groups };
};
