// Onde São Paulo come e bebe: todos os bares, pubs e restaurantes com nome no OpenStreetMap, no centro
// expandido (amenity = bar | pub | restaurant, consulta Overpass ao vivo, guardada em cache).
// First a heat surface accumulates one place at a time (in OSM order, which is spatially random, so the
// city warms up everywhere at once and the hot spots emerge); then the camera cranes into 2.5D and the same
// places rise as hexagonal columns, 500 m across, a wave from the densest cell outward. The three densest
// cells are named and counted (neighbourhood = the OSM outline that contains the cell's centre, else the
// nearest of the candidates).
export const config = {
  duration: 18, labels: 'none', lang: 'pt', locale: 'pt-BR',
  credit: 'Dados: OpenStreetMap (bares, pubs e restaurantes)',
};

const BOX = [-46.715, -23.6, -46.63, -23.54];
// candidate names for the densest cells
const HOODS = ['Vila Madalena', 'Liberdade', 'Consolação', 'Bela Vista', 'República', 'Jardim Paulista', 'Itaim Bibi'];

export default async (s) => {
  const places = await s.pois({ tags: ['amenity=bar', 'amenity=pub', 'amenity=restaurant'], within: BOX, limit: 6000 });
  const hoods = [];
  for (const h of HOODS) hoods.push({ name: h, place: await s.place(`${h}, São Paulo`) });
  const nameOf = (p) => {
    const inside = hoods.find((h) => h.place.geojson && s.geo.inside(p, h.place.geojson));
    if (inside) return inside.name;
    return hoods.slice().sort((a, b) => s.geo.haversine(p, a.place.center) - s.geo.haversine(p, b.place.center))[0].name;
  };

  // 1 · the heat surface builds up, place by place
  s.camera.set({ center: [-46.669, -23.566], zoom: 12.85 });
  s.camera.drift({ at: 0, dur: 7.2, zoom: '+0.2' });
  const heat = s.heat(places, { at: 1, dur: 5.6 }).out({ at: 8.4, dur: 1.6 });

  // 2 · crane into 2.5D; the same places rise as hexagonal columns
  s.camera.crane({ center: [-46.667, -23.5635], zoom: 13.45, pitch: 54, bearing: -16 }, { at: 7, dur: 4.8 });
  s.camera.breathe({ at: 11.4, amount: 0.6 });
  const hx = s.hexbin(places, { size: 0.5, min: 2, height: 1150, at: 8.4 });

  // 3 · the three densest cells, named and counted
  hx.top(3).forEach((b, i) => {
    s.pin(b.center, nameOf(b.center), { kind: 'stem', alt: hx.heightOf(b), stem: 46, sub: `${b.count} lugares`, at: 11.9 + i * 0.45, style: 'place' });
  });

  s.caption('Onde São Paulo come e bebe', { at: 0.6, sub: 'Bares e restaurantes do centro expandido', end: 7.4 });
  s.ticker({ value: (t) => heat.countAt(t), at: 1, pos: 'br', unit: 'bares e restaurantes', label: 'mapeados no OpenStreetMap' });
  s.note('Hexágonos de 500 m · altura = nº de lugares', { at: 12.4, pos: 'bl' });
};
