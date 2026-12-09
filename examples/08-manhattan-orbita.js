// Cidade em 2.5D: Midtown Manhattan com os arranha-céus reais destacados, em ordem de construção.
// Crane down while the city rises, then the camera leans toward each tower as it goes up,
// and a slow orbit over all four at the end.
export const config = { duration: 20, buildings: '3d', labels: { water: true }, lang: 'pt', locale: 'pt-BR' };

const TOWERS = [ // in the order they were finished
  { q: 'Chrysler Building, New York', name: 'Chrysler', h: 319, year: 1930 },
  { q: 'Empire State Building, New York', name: 'Empire State', h: 381, year: 1931 },
  { q: '30 Rockefeller Plaza, New York', name: '30 Rock', h: 259, year: 1933 },
  { q: 'One Vanderbilt, New York', name: 'One Vanderbilt', h: 427, year: 2020 },
];
const MIDTOWN = [-73.9812, 40.7527];

export default async (s) => {
  s.camera.set({ center: MIDTOWN, zoom: 13.7, pitch: 0, bearing: 12 });
  s.camera.crane({ center: MIDTOWN, zoom: 14.9, pitch: 62, bearing: -20 }, { at: 0, dur: 4.2 });
  s.buildingsRise({ at: 0.3, dur: 2.8 });

  const places = [];
  for (const [i, t] of TOWERS.entries()) {
    const b = await s.place(t.q);
    const at = 4.2 + i * 2.7;
    places.push({ ...t, b, at });
    s.extrude(b, { height: t.h, color: s.c.accent, at, dur: 1.6 });
    s.pin(b.center, t.name, { kind: 'stem', stem: 54, alt: t.h, altGrow: true, color: s.c.paper, sub: `${t.h} m · ${t.year}`, at, dur: 1.6 });
  }

  // lean toward each tower as it rises — overlapping moves hand over without stopping — then pull back and orbit
  places.forEach((p, i) => s.camera.to({ center: p.b.center, zoom: 16, pitch: 60, bearing: -30 - 15 * i, offset: [0, 0.12] }, { at: p.at - 0.9, dur: 3.3 }));
  s.camera.to({ center: MIDTOWN, zoom: 14.95, pitch: 60, bearing: -84 }, { at: 13.6, dur: 3.6 });
  s.camera.orbit({ at: 14.4, dur: 5.6, by: -14, ease: 'outSine' });

  s.caption('Midtown Manhattan', { at: 0.8, end: 3.8, sub: 'Quatro torres, de 1930 a 2020' });
};
