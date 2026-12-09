// recipe: orbit — a slow circle over a 2.5D city, with real buildings picked out and labelled at roof height.
export const about = 'Crane down over a rising 2.5D skyline, then orbit it; chosen buildings are extruded in the accent colour and labelled at their rooftops.';
export const params = {
  center: 'REQUIRED. "district or landmark, city" or [lng, lat]',
  landmarks: '[{ q: "Empire State Building, New York", name, height (m), sub }] — real footprints are looked up from q',
  zoom: 'default 14.9', by: 'degrees the camera turns in total, default 96',
  title: 'caption', sub: 'second line under the title',
};
export const example = { recipe: 'orbit', center: [-73.9812, 40.7527], title: 'Midtown Manhattan', landmarks: [{ q: 'Empire State Building, New York', name: 'Empire State', height: 381, sub: '381 m · 1931' }, { q: 'Chrysler Building, New York', name: 'Chrysler', height: 319, sub: '319 m · 1930' }] };

export default async (s, P) => {
  const D = P.duration ?? 20;
  s.brief(P, { buildings: '3d', labels: { water: true } });
  const center = await s.geocode(P.center);
  const zoom = P.zoom ?? 14.9, by = P.by ?? 96;

  // open looking straight down while the city grows, crane into the tilt, and let the crane's swing carry
  // on into the orbit (the orbit starts before the crane has landed, so the camera never stops turning)
  const land = Math.min(6, D * 0.3), swing = Math.max(-40, Math.min(40, by * 0.4));
  s.camera.set({ center, zoom: zoom - 1.4, pitch: 0, bearing: -42 - swing });
  s.buildingsRise({ at: 0.2, dur: Math.min(3.2, land * 0.6) });
  s.camera.crane({ center, zoom, pitch: 64, bearing: -42 }, { at: 0.3, dur: land });
  s.camera.orbit({ at: land - 1.4, dur: D - land + 1.4, by: by - swing, ease: 'linear' });
  s.camera.to({ zoom: '+0.3' }, { at: land, dur: D - land, ease: 'inOutSine' });

  const marks = P.landmarks || [];
  const t0 = land * 0.85, step = marks.length ? Math.min(3.2, (D - t0 - 4) / marks.length) : 0;
  for (const [i, m] of marks.entries()) {
    const b = m.q ? await s.place(m.q) : { center: m.at };
    const at = t0 + i * step, h = m.height ?? 120;
    if (b.geojson && /Polygon/.test(b.geojson.geometry.type)) s.extrude(b, { height: h, at, dur: 1.6 });
    s.pin(b.center, m.name || b.name, { kind: 'stem', stem: 54, alt: h, altGrow: true, color: s.c.paper, sub: m.sub, at, dur: 1.6 });
  }
  if (P.title) s.caption(P.title, { at: 0.8, sub: P.sub });
};
