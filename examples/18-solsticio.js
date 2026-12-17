// O solstício de junho de 2026 (21/06, 08h24 UTC): 24 horas de dia e noite sobre o globo. A sombra da
// noite varre a Terra de leste a oeste enquanto o sol passa a pino sobre o Trópico de Câncer; ao norte do
// Círculo Polar Ártico ela nunca chega (sol da meia-noite), e a Antártida fica no escuro o dia inteiro.
// Fontes: instante do solstício, 21 jun 2026 08:24 UTC (thesuntoday.org, "June Solstice 2026"; Wikipedia,
// "Summer solstice", tabela de solstícios: 08:25 UT). Posição do sol: fórmulas de baixa precisão do
// Astronomical Almanac (declinação 23,44° N neste dia), calculadas por s.daylight(). Latitude do Círculo
// Polar Ártico em 2026: 66°33′50″ N (90° − inclinação do eixo, 23°26′10″).
export const config = {
  duration: 18, globe: true, labels: { countries: true }, roads: false, rail: false,
  lang: 'pt', locale: 'pt-BR', credit: 'Posição do sol: Astronomical Almanac',
};

const ARCTIC = 66.564, CANCER = 23.436;
const FROM = '2026-06-21T00:00Z', TO = '2026-06-22T00:00Z';

export default async (s) => {
  const RUN = 1, DUR = 15;
  // the night side, from midnight to midnight UTC
  const day = s.daylight({ from: FROM, to: TO, at: RUN, dur: DUR });

  // seen from high over the North Atlantic: the night wheels round the pole and never reaches the Arctic
  s.camera.set({ center: [10, 56], zoom: 2.55, pitch: 0, bearing: 0 });
  s.camera.to({ center: [-30, 58], zoom: 2.65 }, { at: 0.3, dur: 17.7, ease: 'inOutSine' });
  s.camera.breathe({ amount: 0.5 });

  // the parallels that tell the story: the Arctic Circle (never dark today) and the Tropic of Cancer (sun overhead)
  const ring = (lat) => Array.from({ length: 181 }, (_, i) => [-180 + i * 2, lat]);
  s.line(ring(ARCTIC), { color: s.c.fg, width: 1.2, dash: [2, 3], opacity: 0.55, casing: false, glow: 0, at: 0.8, dur: 1.2 });
  s.line(ring(CANCER), { color: s.c.fg, width: 1, dash: [1, 3], opacity: 0.35, casing: false, glow: 0, at: 1, dur: 1.2 });
  s.label([-25, ARCTIC + 1.2], 'Círculo Polar Ártico', { at: 1.4, sub: '66°34′ N · sol 24 h hoje' });
  s.label([-12, CANCER + 4.8], 'Trópico de Câncer', { at: 1.8, sub: 'sol a pino' }); // clear of the tropic, where the sun's track runs

  // the sun's own track: the subsolar point slides west along the tropic, one hour every DUR/24 s
  const track = Array.from({ length: 97 }, (_, i) => day.sunAt(RUN + (DUR * i) / 96));
  const sun = s.line(track, { color: s.c.amber, width: 2.4, glow: 0.8, casing: false, trail: { dur: 2.2, keep: 0 } });
  sun.draw({ at: RUN, dur: DUR, ease: 'linear' });

  // the clock (UTC) and the moment of the solstice
  const hhmm = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' });
  s.counter({ at: 1.2, pos: 'tl', size: 56, value: (t) => hhmm.format(day.timeAt(t)).replace(':', 'h') + ' UTC' });
  s.caption('21 de junho de 2026', { at: 1.6, pos: 'bl' });
  const SOLSTICE = RUN + (DUR * (8 + 24 / 60)) / 24; // 08h24 UTC on the film's clock
  s.note('08h24 UTC: solstício', { at: SOLSTICE - 0.2, end: SOLSTICE + 3.2, pos: 'br' });
  s.ping(day.sunAt(SOLSTICE), { at: SOLSTICE, count: 2, color: s.c.amber });
};
