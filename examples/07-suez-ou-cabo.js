// Duas rotas marítimas Xangai → Roterdã comparadas, em tema azul-noite.
// A race: two ships leave Shanghai together at the same 16 knots, so each line draws at the same real speed;
// the Suez ship is home while the other is still off Africa. Then light keeps flowing along both lanes at
// that same speed and spacing: the longer lane needs more ships at sea for the same deliveries.
export const config = { duration: 20, theme: 'night', labels: { countries: true, water: true }, roads: false, lang: 'pt', locale: 'pt-BR', credit: 'Rotas aproximadas' };

const SHARED = [[122.0, 31.0], [123.4, 27.2], [119.9, 23.6], [114.6, 17.2], [110.6, 10.2], [106.6, 5.0]];
const SUEZ = [...SHARED, [104.4, 1.35], [100.6, 3.1], [97.6, 5.7], [94.3, 6.1], [80.6, 5.4], [65.0, 10.5], [52.0, 13.3], [47.5, 12.3], [44.3, 11.95], [43.3, 12.6],
  [42.2, 14.6], [40.2, 17.6], [38.1, 21.6], [35.9, 25.2], [34.2, 27.4], [33.05, 29.0], [32.56, 29.95], [32.38, 31.4], [28.0, 33.6], [20.0, 35.0], [14.0, 36.1], [10.6, 37.7],
  [5.0, 37.6], [-2.0, 36.2], [-5.5, 35.95], [-9.8, 36.5], [-10.3, 39.0], [-10.1, 43.6], [-6.5, 47.2], [-5.7, 48.9], [-2.5, 49.95], [1.4, 51.0], [3.0, 51.8], [4.05, 51.97]];
const CABO = [...SHARED, [106.9, 0.2], [106.3, -3.6], [105.6, -6.1], [95.0, -12.5], [75.0, -20.5], [55.0, -27.5], [45.0, -29.8], [33.0, -33.5], [20.1, -35.9], [17.4, -34.9],
  [10.0, -25.0], [0.0, -10.0], [-10.5, 2.0], [-18.6, 14.0], [-18.4, 24.0], [-15.6, 30.0], [-11.4, 36.6], [-10.3, 39.0], [-10.1, 43.6], [-6.5, 47.2], [-5.7, 48.9], [-2.5, 49.95], [1.4, 51.0], [3.0, 51.8], [4.05, 51.97]];

const START = 1.8, RACE = 11; // seconds the longer voyage takes on screen
const FRAME = { top: 120, bottom: 170, left: 130, right: 440 };

export default async (s) => {
  const suez = s.line(s.geo.spline(SUEZ), { color: s.c.amber, width: 3.2, glow: 0.9 });
  const cabo = s.line(s.geo.spline(CABO), { color: s.c.ice, width: 3.2, glow: 0.9 });
  const days = (km) => km / (16 * 1.852 * 24); // 16 nós = 711 km por dia
  const secPerKm = RACE / cabo.km;              // one screen speed for both ships

  suez.draw({ at: START, dur: suez.km * secPerKm, ease: 'linear' });
  cabo.draw({ at: START, dur: cabo.km * secPerKm, ease: 'linear' });
  s.mover(suez, { icon: 'ship', size: 26, color: s.c.amber, end: START + suez.km * secPerKm + 0.3 });
  s.mover(cabo, { icon: 'ship', size: 26, color: s.c.ice, end: START + RACE + 0.3 });

  // start on Shanghai, widen with the two wakes, then hold on both lanes
  s.camera.set({ center: [116, 22], zoom: 3.6 });
  s.camera.track([suez, cabo], { padding: FRAME, maxZoom: 3.6 });
  s.camera.breathe({ at: START + RACE, amount: 0.8 });

  s.pin(SUEZ[0], 'Xangai', { at: 0.5, color: s.c.paper, kind: 'ring', side: 'top' });
  s.pin(SUEZ.at(-1), 'Roterdã', { at: suez.timeAt(1) - 0.6, color: s.c.paper, kind: 'ring', side: 'top' });
  s.label([32.5, 30.2], 'Canal de Suez', { at: suez.timeAt([32.5, 30.2]), kind: 'dot', size: 8, color: s.c.amber, style: 'note', offset: [70, -64] });
  s.label([18.5, -34.4], 'Cabo da Boa Esperança', { at: cabo.timeAt([18.5, -34.4]), kind: 'dot', size: 8, color: s.c.ice, style: 'note', offset: [70, 40] });

  // after the race: pulses at the same speed and spacing on both lanes — the longer lane needs more ships at sea
  const GAP = 5000; // km between pulses
  suez.flow({ at: START + RACE + 0.4, count: Math.round(suez.km / GAP), dur: suez.km * secPerKm * 0.9, dim: 0.6 });
  cabo.flow({ at: START + RACE + 0.4, count: Math.round(cabo.km / GAP), dur: cabo.km * secPerKm * 0.9, dim: 0.6 });

  s.counter({ follow: suez, to: days(suez.km), unit: 'dias', at: START, pos: 'r', size: 62, color: s.c.amber, label: `via Suez · ${Math.round(suez.km).toLocaleString('pt-BR')} km` });
  s.counter({ follow: cabo, to: days(cabo.km), unit: 'dias', at: START, pos: 'r', size: 62, color: s.c.ice, label: `via Cabo · ${Math.round(cabo.km).toLocaleString('pt-BR')} km` });
  s.caption('Xangai → Roterdã', { at: 0.6, end: 6, sub: 'Navegando a 16 nós' });
};
