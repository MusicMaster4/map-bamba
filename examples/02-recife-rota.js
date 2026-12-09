// Rota real pelas ruas do Recife: de Boa Viagem a Casa Forte, com prédios em 2.5D.
// Establish the whole trip from above, crane down into the start, ride the route, then rise into a tilted overview.
export const config = { duration: 20, buildings: '3d', lang: 'pt', locale: 'pt-BR' };

export default async (s) => {
  const route = await s.route(['Praça de Boa Viagem, Recife', 'Praça de Casa Forte, Recife']);
  const [a, b] = route.stops;

  s.camera.set({ fit: route, padding: 170 });
  s.line(route, { color: s.c.alpha(s.c.paper, 0.5), width: 2.4, dash: [1, 2], glow: 0, head: false, at: 0.4, dur: 1 }); // the plan, quietly
  const line = s.line(route, { width: 6, glow: 0.8 });
  s.pin(a, 'Boa Viagem', { at: 0.6, kind: 'ring' });
  s.pin(b, 'Casa Forte', { at: 1.0, side: 'left' });

  s.camera.crane({ center: a, zoom: 15.4, pitch: 58, bearing: -20 }, { at: 1.4, dur: 4.2 });
  line.draw({ at: 4.9, dur: 10.6 });
  s.camera.follow(line, { zoom: 15.4, pitch: 58, bearing: 'auto', pullBack: 0.5, lag: 0.6 });
  s.mover(line, { icon: 'arrow', size: 34, end: 16 });
  s.camera.to({ fit: route, padding: { top: 150, bottom: 170, left: 260, right: 260 }, pitch: 42, bearing: -14, zoomOffset: 0.35 }, { at: 15.3, dur: 3.4 });
  s.camera.orbit({ at: 17.2, dur: 2.8, by: 6, ease: 'linear' });

  s.caption('De Boa Viagem a Casa Forte', { at: 0.5, end: 4.6, sub: 'Recife, Pernambuco' });
  s.counter({ follow: line, to: route.km, unit: 'km', decimals: 1, roll: true, at: 4.9, pos: 'br', label: 'pelas ruas do Recife' });
};
