// Estabelecimentos reais do OpenStreetMap: todos os cafés do Marais, em Paris.
// A wave leaves Place des Vosges and each café lands the moment the wave reaches it; then the camera
// cranes down into the square, where the café names can be read.
export const config = { duration: 20, labels: { water: true, streets: true }, lang: 'pt', locale: 'pt-BR', credit: 'Dados: OpenStreetMap' };

const T0 = 2.4, WAVE = 11;

export default async (s) => {
  const marais = await s.place('Le Marais, Paris');
  const square = await s.place('Square Louis XIII, Paris'); // the garden in the middle of Place des Vosges (a real outline)
  const vosges = square.center;
  const cafes = await s.pois({ tags: 'amenity=cafe', within: marais });
  const km = (d) => s.geo.haversine(vosges, [d.lng, d.lat]);
  const reach = Math.max(...cafes.map(km)) * 1.02;

  // one wave to the farthest café; invert its radius to find when it passes each one
  const wave = s.ripple(vosges, { radius: reach, count: 1, at: T0, dur: WAVE, width: 1.4, opacity: 0.8 });
  const arrive = (d) => { let a = T0, b = T0 + WAVE; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (wave.radiusAt(m) < km(d)) a = m; else b = m; } return b; };
  cafes.forEach((d) => (d.t = arrive(d)));

  s.camera.set({ fit: marais, padding: 110 });
  s.camera.drift({ at: 0, dur: 12.4, zoom: '+0.18', bearing: '-3' });
  s.camera.crane({ center: vosges, zoom: 16.4, pitch: 50, bearing: '-24' }, { at: 12.4, dur: 5.4 });
  s.camera.breathe({ at: 17, amount: 0.7 });

  s.area(marais, { color: s.c.paper, fill: 0.04, strokeWidth: 1.4, strokeOpacity: 0.7, slot: 'mid', at: 0.4, dur: 1.8 });
  s.area(square.geojson, { color: s.c.accent, fill: 0.1, strokeWidth: 1.8, slot: 'mid', at: 1.8, dur: 1 }).flash({ at: 16 });
  s.ping(vosges, { at: T0 - 0.3, count: 2, size: 120 });

  s.points(cafes, { at: (d) => d.t, size: 4.6, pulse: 0.9, glow: 0.7, label: 'name', labelSize: 13, labelMinZoom: 15.6 });

  s.caption('Os cafés do Marais', { at: 0.6, sub: 'Paris, 3º e 4º arrondissements' });
  s.label(vosges, 'Place des Vosges', { at: 16.2, style: 'place' });
  s.ticker({ value: (t) => cafes.filter((d) => d.t <= t).length, at: T0, pos: 'br', unit: 'cafés', label: 'mapeados no OpenStreetMap' });
};
