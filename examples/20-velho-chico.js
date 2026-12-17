// O Velho Chico: o Rio São Francisco da nascente, na Serra da Canastra, ao Atlântico — o nome do rio
// escrito ao longo dele e os estados que ele atravessa, em capitulares espaçadas, como num atlas.
// Comprimento: 2.814 km a partir da nascente histórica (Serra da Canastra), levantamento da Codevasf
// (2002), citado em pt.wikipedia.org/wiki/Rio_São_Francisco. Curso: traço esquemático pelas sedes das
// cidades ribeirinhas, da nascente à foz entre Piaçabuçu (AL) e Brejo Grande (SE); liga as cidades e não
// desenha cada meandro (por isso mede menos que o rio). Posições aproximadas: 18 das 29 cidades batem com o
// geocodificador do OpenStreetMap a menos de 1,5 km; nas outras ele devolve o centro do município, não a
// sede à beira do rio, e valem as coordenadas da sede. Contornos dos estados: OpenStreetMap (s.place).
export const config = {
  duration: 18, lang: 'pt', locale: 'pt-BR',
  labels: { countries: true, cities: true, water: true }, roads: false, rail: false,
  credit: 'Dados: Codevasf (2002), OpenStreetMap',
};

// o curso, de montante para jusante: [lng, lat] das cidades à beira do rio
const COURSE = [
  [-46.447, -20.243], // nascente histórica, Parque Nacional da Serra da Canastra
  [-46.367, -20.328], // Vargem Bonita
  [-45.711, -20.174], // Iguatama
  [-45.248, -18.205], // Três Marias (barragem)
  [-44.941, -17.345], // Pirapora
  [-45.068, -16.369], // São Romão
  [-44.864, -15.948], // São Francisco
  [-44.362, -15.488], // Januária
  [-43.932, -14.756], // Manga
  [-43.765, -14.303], // Carinhanha
  [-43.418, -13.255], // Bom Jesus da Lapa
  [-43.216, -12.185], // Ibotirama
  [-43.142, -11.089], // Barra
  [-42.727, -10.823], // Xique-Xique
  [-42.497, -10.003], // Pilão Arcado
  [-42.081, -9.622], // Remanso (lago de Sobradinho)
  [-41.882, -9.741], // Sento Sé
  [-40.821, -9.431], // barragem de Sobradinho
  [-40.502, -9.412], // Juazeiro
  [-39.826, -8.807], // Santa Maria da Boa Vista
  [-39.310, -8.508], // Cabrobó
  [-38.963, -8.754], // Belém do São Francisco
  [-38.221, -8.970], // Petrolândia
  [-38.214, -9.403], // Paulo Afonso
  [-37.757, -9.624], // Piranhas
  [-37.437, -9.748], // Pão de Açúcar
  [-36.998, -9.970], // Traipu
  [-36.837, -10.212], // Propriá
  [-36.582, -10.287], // Penedo
  [-36.433, -10.405], // Piaçabuçu
  [-36.395, -10.505], // foz, no Atlântico
];

export default async (s) => {
  const river = s.geo.spline(COURSE, 10);
  const src = COURSE[0], mouth = COURSE.at(-1);
  const [mg, ba, pe] = await Promise.all(['Minas Gerais, Brasil', 'Bahia, Brasil', 'Pernambuco, Brasil'].map((q) => s.place(q, { simplify: 0.01 })));

  // camera: close on the upper river, a slow drift downstream with the head, then back to the whole course
  s.camera.set({ center: [-45.0, -18.4], zoom: 6.55, pitch: 32, bearing: -6 });
  s.camera.path([
    { center: [-43.7, -14.6], zoom: 6.4, pitch: 34, bearing: -2 },
    { center: [-41.0, -10.6], zoom: 6.3, pitch: 30, bearing: 4 },
  ], { at: 1.4, dur: 9 });
  s.camera.to({ center: [-41.5, -14.9], zoom: 5.62, pitch: 12, bearing: 0 }, { at: 10.3, dur: 4.8 });
  s.camera.breathe();

  // the states, quiet, as the river reaches them
  s.areaLabel(mg, 'Minas Gerais', { at: 0.5, spread: 0.56, curve: 0.05 });
  s.areaLabel(ba, 'Bahia', { at: 4.8, spread: 0.48, curve: 0.04 });
  s.areaLabel(pe, 'Pernambuco', { at: 8.6, spread: 0.42 });

  // the river draws itself from the source to the sea; its name is written along it as the head passes
  const line = s.line(river, { width: 3, glow: 0.45 }).draw({ at: 1.2, dur: 10 });
  s.pathText(line, 'Rio São Francisco', { size: 22 });

  s.pin(src, 'Nascente', { at: 1, side: 'left', sub: 'Serra da Canastra · MG' });
  s.pin(mouth, 'Foz', { at: line.timeAt(1) - 0.2, sub: 'entre Alagoas e Sergipe' });
  s.caption('2.814 km da Serra da Canastra ao mar', { at: 12.4, pos: 'tl' });
};
