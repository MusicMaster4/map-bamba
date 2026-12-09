// Mapa de dados em 2.5D: a população do Brasil por estado e nas 12 maiores cidades.
// Fonte: IBGE, Censo Demográfico 2022, população residente (tabela 4714, API SIDRA, consultada em dez/2026).
// Contornos dos estados: malha do IBGE (servicodados.ibge.gov.br/api/v3/malhas).
export const config = {
  duration: 20, labels: 'none', roads: false, rail: false, boundaries: false,
  lang: 'pt', locale: 'pt-BR', credit: 'Dados: IBGE, Censo 2022',
};

// população por estado, pelo código IBGE da UF
const UF = {
  11: 1581196, 12: 830018, 13: 3941613, 14: 636707, 15: 8120131, 16: 733759, 17: 1511460,
  21: 6776699, 22: 3271199, 23: 8794957, 24: 3302729, 25: 3974687, 26: 9058931, 27: 3127683, 28: 2210004, 29: 14141626,
  31: 20539989, 32: 3833712, 33: 16055174, 35: 44411238,
  41: 11444380, 42: 7610361, 43: 10882965,
  50: 2757013, 51: 3658649, 52: 7056495, 53: 2817381,
};
// as 12 cidades mais populosas
const CITIES = [
  { name: 'São Paulo', lng: -46.63, lat: -23.55, pop: 11451999 },
  { name: 'Rio de Janeiro', lng: -43.21, lat: -22.91, pop: 6211223 },
  { name: 'Brasília', lng: -47.88, lat: -15.79, pop: 2817381 },
  { name: 'Fortaleza', lng: -38.53, lat: -3.79, pop: 2428708 },
  { name: 'Salvador', lng: -38.48, lat: -12.98, pop: 2417678 },
  { name: 'Belo Horizonte', lng: -43.95, lat: -19.92, pop: 2315560 },
  { name: 'Manaus', lng: -59.98, lat: -3.13, pop: 2063689 },
  { name: 'Curitiba', lng: -49.27, lat: -25.43, pop: 1773718 },
  { name: 'Recife', lng: -34.88, lat: -8.06, pop: 1488920 },
  { name: 'Goiânia', lng: -49.27, lat: -16.64, pop: 1437366 },
  { name: 'Porto Alegre', lng: -51.23, lat: -30.03, pop: 1332845 },
  { name: 'Belém', lng: -48.47, lat: -1.45, pop: 1303403 },
];

export default async (s) => {
  const states = await s.load('https://servicodados.ibge.gov.br/api/v3/malhas/paises/BR?formato=application/vnd.geo+json&intrarregiao=UF&qualidade=intermediaria');
  const pop = (f) => UF[f.properties.codarea];
  // três tons do mesmo acento, em escala logarítmica: 0,5 · 5 · 50 milhões
  const tones = [s.c.mix(s.c.bg, s.c.accent, 0.1), s.c.accent, s.c.mix(s.c.accent, s.c.paper, 0.6)];

  // 1 · os estados acendem do menos ao mais populoso
  const choro = s.choropleth(states, { value: pop, colors: tones, scale: 'log', domain: [5e5, 5e7], order: 'value', at: 1.2, stagger: 0.2, slot: 'mid' });
  s.legend([['0,5 milhão', 0], ['5 milhões', 1], ['50 milhões', 2]].map(([label, i]) => ({ label, color: tones[i], kind: 'fill' })), { at: 7.2, pos: 'bl' });

  // o total sobe à medida que cada estado acende
  const lit = (t) => states.features.reduce((sum, f, i) => sum + pop(f) * Math.min(1, Math.max(0, (t - choro.timeOf(i)) / 0.5)), 0);
  s.counter({ value: (t) => lit(t) / 1e6, roll: true, decimals: 1, unit: 'milhões', label: 'de habitantes', at: 1.2, pos: 'br' });

  // 2 · a câmera desce e inclina; as 12 maiores cidades sobem em colunas
  s.camera.set({ center: [-53.5, -15], zoom: 3.85 });
  s.camera.drift({ at: 0, dur: 7.4, zoom: '+0.08' });
  s.camera.crane({ center: [-47, -15.5], zoom: 4.35, pitch: 52, bearing: -16 }, { at: 7.2, dur: 6 });
  s.camera.orbit({ at: 13.2, dur: 6.8, by: -10, ease: 'outSine' });
  s.camera.breathe({ amount: 0.5 });

  const bars = s.bars(CITIES, { value: 'pop', color: '#FFFFFF', at: 10.4, stagger: 0.12, size: 60, max: 1100000 });
  const mi = (v) => (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' milhões';
  CITIES.slice(0, 2).forEach((c, i) => s.pin([c.lng, c.lat], c.name, { kind: 'stem', alt: bars.heights[i], at: 12.4 + i * 0.4, sub: mi(c.pop), color: s.c.paper }));

  // 3 · uma cidade só tem mais gente que a maioria dos estados
  const sp = CITIES[0], smaller = Object.values(UF).filter((v) => v < sp.pop).length;
  s.spotlight([sp.lng, sp.lat], { at: 14.4, radius: 190 });
  s.note(`Só a cidade de São Paulo supera ${smaller} dos 27 estados`, { at: 15, pos: 'tl' });

  s.caption('Onde vivem os brasileiros', { at: 0.5, end: 6.6, sub: 'Censo 2022, por estado e nas 12 maiores cidades' });
};
