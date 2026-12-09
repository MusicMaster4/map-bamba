// Voo São Paulo → Tóquio sobre o globo, pela rota ortodrômica (great circle).
// The whole route waits on the globe as a faint dash; a journey strip below ticks off where the great circle
// crosses the Equator and the Arctic Circle (both computed from the arc itself).
export const config = { duration: 20, globe: true, graticule: true, labels: { countries: true, water: true }, roads: false, lang: 'pt', locale: 'pt-BR' };

export default async (s) => {
  const GRU = [-46.4731, -23.4356], NRT = [140.3929, 35.772];
  const arc = s.arc(GRU, NRT); // [[lng, lat], …]
  const crossing = (lat) => arc.find((p) => p[1] >= lat); // first point of the arc north of `lat`

  s.line(arc, { color: s.c.alpha(s.c.amber, 0.35), width: 1.6, dash: [1, 2.4], glow: 0, head: false, at: 1.0, dur: 1.2 });
  const line = s.line(arc, { color: s.c.amber, width: 3.5, glow: 1 });

  s.camera.set({ center: GRU, zoom: 4.7 });
  s.pin(GRU, 'São Paulo', { at: 0.5, end: 5.2, sub: 'Guarulhos · GRU', color: s.c.amber });
  line.draw({ at: 2.2, dur: 13.5 });
  s.camera.follow(line, { zoom: 3.1, settle: 4.5, ahead: 0.1 });
  s.mover(line, { icon: 'plane', size: 46, end: 15.9 });
  s.pin(NRT, 'Tóquio', { at: 15.2, sub: 'Narita · NRT', color: s.c.amber, side: 'left' });
  s.camera.to({ zoom: '+0.8' }, { at: 15.4, dur: 4.6, ease: 'outCubic' });

  s.counter({ follow: line, to: line.km, unit: 'km', at: 2.2, pos: 'tr' });
  s.routebar(line, {
    at: 2.2, km: true, width: 980, color: s.c.amber,
    stops: [{ at: 0, label: 'São Paulo' }, { at: crossing(0), label: 'Equador' }, { at: crossing(66.56), label: 'Círculo Polar Ártico' }, { at: 1, label: 'Tóquio' }],
  });
};
