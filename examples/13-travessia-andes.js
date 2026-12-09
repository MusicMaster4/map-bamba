// Uma viagem contada por instrumentos: de Santiago a Mendoza, cruzando os Andes pelo Paso Los Libertadores.
// Rota: OSRM sobre OpenStreetMap. Altitude: Copernicus DEM GLO-90, pela API de elevação do Open-Meteo
// (100 amostras ao longo da rota, buscadas uma vez e guardadas no cache).
export const config = {
  duration: 20, terrain: 1.5, hillshade: 0.6, labels: 'none', rail: false,
  lang: 'pt', locale: 'pt-BR', credit: 'Altitude: Copernicus DEM via Open-Meteo',
};

const STOPS = [
  { name: 'Santiago', p: [-70.6506, -33.4378] },
  { name: 'Los Andes', p: [-70.598, -32.834] },
  { name: 'Los Libertadores', p: [-70.09, -32.83] },   // túnel Cristo Redentor: a fronteira, a 3 200 m
  { name: 'Puente del Inca', p: [-69.909, -32.825] },
  { name: 'Uspallata', p: [-69.346, -32.593] },
  { name: 'Mendoza', p: [-68.8446, -32.8894] },
];
const ACONCAGUA = [-70.0109, -32.6532]; // 6 961 m, o ponto mais alto das Américas

export default async (s) => {
  const route = await s.route([STOPS[0].p, STOPS.at(-1).p]);

  // altitude real em 100 pontos igualmente espaçados ao longo da rota
  const N = 100, along = new s.geo.PathMetric(route.geometry.coordinates); // .at(f): o ponto a uma fração f da distância
  const pts = Array.from({ length: N }, (_, i) => along.at(i / (N - 1)));
  const { elevation } = await s.load('https://api.open-meteo.com/v1/elevation'
    + `?latitude=${pts.map((p) => p[1].toFixed(4)).join(',')}&longitude=${pts.map((p) => p[0].toFixed(4)).join(',')}`);
  const top = Math.max(...elevation);
  const altAt = (f) => elevation[Math.round(f * (N - 1))];

  // a linha esquenta com a altitude: escura no vale, quase branca no passo
  const line = s.line(route, {
    width: 5, glow: 0.7,
    color: (f) => s.c.mix(s.c.mix(s.c.bg, s.c.accent, 0.55), s.c.mix(s.c.accent, '#FFFFFF', 0.55), altAt(f) / top),
  });
  line.draw({ at: 1.4, dur: 15 });

  s.camera.set({ center: STOPS[0].p, zoom: 10.4, pitch: 44, bearing: 8 });
  s.camera.track(line, { pitch: 46, bearing: 8, maxZoom: 10.4, padding: { top: 170, bottom: 260, left: 200, right: 200 } });
  s.camera.orbit({ at: 16.4, dur: 3.6, by: 7, ease: 'outSine' });
  s.camera.breathe({ amount: 0.6 });

  // paradas numeradas no mapa; os nomes ficam na régua da viagem
  STOPS.forEach((d, i) => s.pin(d.p, null, { kind: 'num', at: i ? line.timeAt(d.p) : 1 }));
  s.routebar(line, { stops: STOPS.map((d, i) => ({ at: d.p, label: `${i + 1}  ${d.name}` })), km: true, width: 820 });
  s.profile(line, elevation, { unit: 'm', label: 'Altitude', pos: 'br', width: 380, height: 64 });
  s.scalebar({ pos: 'bl', north: true });

  s.pin(ACONCAGUA, 'Aconcagua', { kind: 'ring', sub: '6.961 m', at: line.timeAt(STOPS[3].p) - 0.6, color: s.c.paper });
  s.caption('Cruzando os Andes', { at: 0.4, end: 5, pos: 'tl', sub: 'De Santiago a Mendoza, de carro' });
};
