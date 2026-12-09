// Rede de fluxos no globo: para onde foram as exportações do Brasil em 2025, os 30 maiores destinos.
// Fonte: Comex Stat (MDIC), exportações 2025 por país, valor FOB em US$
// (api-comexstat.mdic.gov.br, consultado em dez/2026). Total do ano: US$ 348,3 bi.
// Cada fluxo vai de Brasília à capital do país de destino (um ponto simbólico, não o porto).
export const config = {
  duration: 20, globe: true, graticule: true, labels: 'none', roads: false, rail: false,
  lang: 'pt', locale: 'pt-BR', credit: 'Dados: Comex Stat/MDIC',
};

const TOTAL = 348.3; // US$ bi, todos os destinos
// [destino, capital [lng, lat], US$ bi] — na ordem em que os fluxos partem: Américas, Europa, África e Oriente Médio, Ásia
const DEST = [
  ['Argentina', [-58.38, -34.6], 18.11], ['Paraguai', [-57.63, -25.28], 4.01], ['Uruguai', [-56.19, -34.91], 3.54],
  ['Chile', [-70.65, -33.44], 7.18], ['Peru', [-77.03, -12.05], 3.18], ['Colômbia', [-74.08, 4.65], 3.43],
  ['México', [-99.13, 19.43], 7.73], ['Estados Unidos', [-77.04, 38.9], 37.68], ['Canadá', [-75.69, 45.42], 7.25],
  ['Portugal', [-9.14, 38.71], 3.3], ['Espanha', [-3.7, 40.42], 8.78], ['França', [2.32, 48.86], 3.1],
  ['Reino Unido', [-0.13, 51.51], 4.03], ['Bélgica', [4.35, 50.85], 4.04], ['Países Baixos', [4.89, 52.37], 11.73],
  ['Alemanha', [13.4, 52.52], 6.52], ['Itália', [12.48, 41.89], 5.36], ['Turquia', [32.85, 39.92], 4.15],
  ['Egito', [31.24, 30.04], 3.73], ['Arábia Saudita', [46.72, 24.64], 3.12], ['Emirados Árabes', [54.38, 24.45], 3.76],
  ['Índia', [77.21, 28.61], 6.87], ['Tailândia', [100.49, 13.75], 3.14], ['Malásia', [101.69, 3.15], 3.53],
  ['Singapura', [103.82, 1.36], 7.35], ['Indonésia', [106.83, -6.18], 4.13], ['Vietnã', [105.85, 21.03], 3.76],
  ['Coreia do Sul', [126.98, 37.57], 5.47], ['Japão', [139.76, 35.68], 5.49],
  ['China', [116.39, 39.91], 99.94], // por último: o maior fluxo, seguido pela câmera
].map(([name, to, usd]) => ({ name, to, usd }));

export default async (s) => {
  const BSB = [-47.88, -15.79];
  const china = DEST.at(-1);
  const km = (d) => s.geo.haversine(BSB, d.to);

  // 29 fluxos partem entre 1,8 s e 8 s; o da China sai sozinho, mais lento, às 9,4 s
  DEST.forEach((d, i) => {
    d.from = BSB;
    d.at = d === china ? 9.4 : 1.8 + i * 0.22;
    d.dur = d === china ? 6.2 : 1.1 + km(d) / 6000;
  });
  const arcs = s.arcs(DEST, {
    at: (d) => d.at, dur: (d) => d.dur, stagger: 0,
    width: (d) => 0.7 + 6.2 * Math.sqrt(d.usd / china.usd),   // largura ∝ √valor
    opacity: (d) => (d === china ? 1 : 0.85),
    trail: { dur: 1.4, keep: 0.3 }, glow: 0.8,
  });

  const [brasil] = await s.countries('BR');
  s.area(brasil, { fill: 0.06, inner: 0.35, strokeWidth: 0.8, in: 'fade', at: 0.2, dur: 1.4 });
  s.ping(BSB, { at: 0.9, count: 3, size: 170 });

  // câmera: Brasil → recua para ver o leque → acompanha o fluxo da China até a Ásia
  s.camera.set({ center: [-52, -14], zoom: 3.55 });
  s.camera.to({ center: [-38, 12], zoom: 2.75 }, { at: 1.2, dur: 7.4 });
  s.camera.follow(arcs.lines.at(-1), { zoom: 2.85, blend: 1.8 });
  s.camera.to({ center: [114, 28], zoom: 3.25 }, { at: 15.6, dur: 4.4, ease: 'outSine' });
  s.camera.breathe({ amount: 0.6 });

  // só os maiores destinos ganham nome, quando o fluxo chega
  const bi = (v) => 'US$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' bi';
  const tag = (d, o = {}) => s.pin(d.to, d.name, { kind: 'none', at: d.at + d.dur - 0.1, sub: bi(d.usd), ...o });
  const by = Object.fromEntries(DEST.map((d) => [d.name, d]));
  tag(by['Estados Unidos'], { end: 9.6 });
  tag(by['Argentina'], { end: 9.6 });
  tag(by['Países Baixos'], { end: 9.8 });
  s.ping(china.to, { at: china.at + china.dur, count: 2, size: 130 });
  tag(china, { textSize: 30, side: 'left', sub: `${bi(china.usd)} · ${Math.round((china.usd / TOTAL) * 100)}% do total` });

  s.caption('Para onde vai o que o Brasil vende', { at: 0.6, end: 6.2, sub: 'Exportações de 2025 · 30 maiores destinos' });
  s.counter({
    value: (t) => DEST.reduce((sum, d, i) => sum + d.usd * arcs.lines[i].progress(t), 0),
    roll: true, prefix: 'US$', unit: 'bi', label: `de US$ ${TOTAL.toLocaleString('pt-BR')} bi exportados no ano`, at: 1.8, pos: 'br',
  });
};
