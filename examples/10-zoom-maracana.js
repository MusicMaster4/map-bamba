// Zoom contínuo do espaço até uma rua: da Terra inteira ao Maracanã.
// No step-by-step captions: at each scale the real outline of where we are traces itself (Brazil, the city
// of Rio, the stadium) and hands over to the next; at street level the city dims around the stadium.
export const config = { duration: 20, globe: true, hillshade: true, buildings: '3d', lang: 'pt', locale: 'pt-BR' };

export default async (s) => {
  const [brasil] = await s.countries('BR');
  const rio = await s.place('Rio de Janeiro, RJ, Brasil');
  const estadio = await s.place('Estádio do Maracanã, Rio de Janeiro');
  const maracana = s.geo.centroid(estadio.geojson); // the middle of the pitch

  s.camera.set({ center: [-34, -2], zoom: 2.7 });
  s.camera.to({ center: maracana, zoom: 16.3, pitch: 58, bearing: 24 }, { at: 1, dur: 15, curve: 1.0, ease: 'inOutSine' });
  s.camera.orbit({ at: 15, dur: 5, by: 34, ease: 'outSine' });

  const shape = { color: s.c.accent, fill: 0.06, strokeWidth: 1.6, glow: 0.6, outDur: 1.2 };
  s.area(brasil, { ...shape, at: 1.6, dur: 2.2, end: 4.8 });
  s.area(rio.geojson, { ...shape, at: 6.4, dur: 1.8, end: 9.4 });
  s.area(estadio.geojson, { ...shape, fill: 0.14, strokeWidth: 2.2, slot: 'mid', at: 10.6, dur: 1.6, end: 14.2 });
  s.spotlight(maracana, { at: 13.8, dur: 1.8, radius: 280 });   // then the rest of the city steps back
  s.ping(maracana, { at: 14.6, count: 3, size: 260 });

  s.caption('Estádio do Maracanã', { at: 14.4, sub: '22°54′44″S 43°13′49″O' });
};
