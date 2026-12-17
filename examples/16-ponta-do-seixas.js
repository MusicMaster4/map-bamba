// Do ponto mais a leste das Américas ao ponto mais a oeste da África, marcado à caneta.
// Ponta do Seixas (João Pessoa, PB), 7°09′19″S 34°47′35″W — Wikipedia, "Ponta do Seixas"
// (o extremo oriental do continente americano). Pointe des Almadies (Dakar, Senegal), 14°44′38″N
// 17°31′48″W — Wikipedia, "Pointe des Almadies" (o extremo ocidental do continente africano).
// Distância: ortodrômica entre essas coordenadas (s.geo.haversine, raio médio 6.371 km).
export const config = {
  duration: 18, globe: true, lang: 'pt', locale: 'pt-BR', credit: 'Coordenadas: Wikipedia',
  // no city names: the two pins are the only places that matter (and Recife would sit under "PB")
  labels: { countries: true, states: false, cities: false, hoods: true, streets: true, water: true },
};

const SEIXAS = [-(34 + 47 / 60 + 35 / 3600), -(7 + 9 / 60 + 19 / 3600)];
const ALMADIES = [-(17 + 31 / 60 + 48 / 3600), 14 + 44 / 60 + 38 / 3600];

export default async (s) => {
  // close on the cape: the coast runs north–south, the open Atlantic to the right
  s.camera.set({ center: [SEIXAS[0] - 0.012, SEIXAS[1] + 0.004], zoom: 12.6, pitch: 0, bearing: 0 });
  s.camera.drift({ at: 0, dur: 5.4, zoom: '+0.25' });

  const seixas = s.pin(SEIXAS, 'Ponta do Seixas', { at: 0.6, sub: 'João Pessoa · PB', side: 'left' });
  // the pen: a loop round the cape, then a note from the open sea
  const loop = s.mark(seixas, { at: 1.8, end: 6.4 });
  s.arrow({ offset: [250, -150] }, loop, { label: 'o ponto mais a leste\ndas Américas', at: 2.9, end: 6.4 });

  // pull back across the Atlantic, both ends in frame
  const mid = [(SEIXAS[0] + ALMADIES[0]) / 2, (SEIXAS[1] + ALMADIES[1]) / 2];
  s.camera.to({ center: mid, zoom: 4.15 }, { at: 5.4, dur: 4.2 });
  s.camera.to({ zoom: '+0.12', bearing: '-3' }, { at: 9.6, dur: 8.4, ease: 'linear' });
  s.camera.breathe({ at: 9, dur: 9 });

  const almadies = s.pin(ALMADIES, 'Pointe des Almadies', { at: 8.6, sub: 'Dakar · o ponto mais a oeste da África', side: 'left' });
  s.measure(seixas, almadies, { at: 9.9, dur: 1.6 });

  s.caption('Entre as Américas e a África', { at: 12.4, sub: 'de extremo a extremo, em linha reta sobre o globo' });
};
