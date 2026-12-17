// Roraima: o estado com menos gente do Brasil, e quase dois terços dela numa cidade só.
// Fonte: IBGE, Censo Demográfico 2022, população residente (tabela 4714, API SIDRA, consultada em dez/2026):
// por UF (os mesmos números de 12-censo-brasil.js) e Boa Vista (município 1400100): 413.486 habitantes.
// Contornos dos estados: malha do IBGE (servicodados.ibge.gov.br/api/v3/malhas).
// Mostra s.ramp() (a escala de cor do mapa, com o cursor que desliza até Roraima) e s.locator() (onde
// estamos no Brasil quando a câmera desce até Boa Vista).
export const config = {
  duration: 18, boundaries: false, rail: false,
  lang: 'pt', locale: 'pt-BR', credit: 'Dados: IBGE, Censo 2022',
};

// população residente por UF, pelo código IBGE
const UF = {
  11: 1581196, 12: 830018, 13: 3941613, 14: 636707, 15: 8120131, 16: 733759, 17: 1511460,
  21: 6776699, 22: 3271199, 23: 8794957, 24: 3302729, 25: 3974687, 26: 9058931, 27: 3127683, 28: 2210004, 29: 14141626,
  31: 20539989, 32: 3833712, 33: 16055174, 35: 44411238,
  41: 11444380, 42: 7610361, 43: 10882965,
  50: 2757013, 51: 3658649, 52: 7056495, 53: 2817381,
};
const BOA_VISTA = { at: [-60.6733, 2.8197], pop: 413486 };

export default async (s) => {
  const states = await s.load('https://servicodados.ibge.gov.br/api/v3/malhas/paises/BR?formato=application/vnd.geo+json&intrarregiao=UF&qualidade=intermediaria');
  const roraima = states.features.find((f) => +f.properties.codarea === 14);
  const pop = (f) => UF[f.properties.codarea];
  const tones = [s.c.mix(s.c.bg, s.c.accent, 0.12), s.c.accent, s.c.mix(s.c.accent, s.c.paper, 0.6)];

  // 1 · o Brasil acende estado a estado, do menos ao mais populoso; a escala se abre junto
  s.camera.set({ center: [-53.5, -15], zoom: 3.85 });
  s.camera.drift({ at: 0, dur: 6.6, zoom: '+0.1' });
  const choro = s.choropleth(states, { value: pop, colors: tones, scale: 'log', order: 'value', at: 0.6, stagger: 0.1, slot: 'mid', end: 6.9, outDur: 1.4 });
  const ramp = s.ramp(choro, { pos: 'bl', label: 'População por estado', unit: 'hab.', width: 300, end: 6.9 });

  // 2 · o cursor da escala vai ao fim de baixo: Roraima
  ramp.point(UF[14], { at: 4.6 });
  s.pin(s.geo.centroid(roraima), 'Roraima', { at: 4.9, sub: '636 mil habitantes', end: 7, kind: 'ring' });

  // 3 · a câmera desce até Boa Vista; o mapa de cima mostra onde estamos
  s.camera.to({ center: BOA_VISTA.at, zoom: 11.6, pitch: 38, bearing: -12 }, { at: 6.4, dur: 5.6 });
  s.camera.breathe({ at: 12, dur: 6 });
  s.locator({ pos: 'tr', highlight: roraima, label: 'Brasil' });
  s.pin(BOA_VISTA.at, 'Boa Vista', { at: 10.6, sub: 'capital de Roraima' });
  const share = Math.round((BOA_VISTA.pop / UF[14]) * 100);
  s.note(`${share}% dos roraimenses moram na capital`, { at: 12.4, pos: 'bl' });
};
