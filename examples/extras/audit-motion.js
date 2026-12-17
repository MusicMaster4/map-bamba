// Fixture for the motion & pacing checks (src/runtime/audit/motion.js): a deliberately bad 20 s scene.
// `bamba check examples/extras/audit-motion.js` should list each finding below once. Do not render it.
// Not provoked here (they exclude the rest): "the camera never moves" / "only breathes", "ends mid-move".
export const config = { duration: 20, labels: 'none', roads: false, rail: false, credit: false };

const LISBOA = [-9.14, 38.72], MOSCOW = [37.62, 55.75], MINSK = [27.56, 53.9];

export default async (s) => {
  s.camera.set({ center: LISBOA, zoom: 5 });
  s.camera.smooth(0); // no handover smoothing, so the pan below kicks

  // 0–2.4 s: nothing moves and nothing arrives                             → frozen frame (warn)
  s.camera.to({ center: MOSCOW, zoom: 5 }, { at: 2.4, dur: 0.6 }); //        → too fast to follow (warn)
  s.pin(MINSK, 'Minsk', { at: 2.5 }); //                                     → label arrives mid-whip (hint)
  s.caption('Uma legenda longa demais para o tempo que fica na tela', { at: 3.4, end: 4.4 }); // → reading time (warn)
  s.pin([30, 57], '', { at: 4, dur: 0.2, end: 4.2, outDur: 0.1 }); //       → flash (warn)
  s.pin([33, 52], '', { at: 4.5, dur: 1.2, end: 5 }); //                     → leaves before its entrance ends (warn)
  s.camera.to({ center: [45, 55.75] }, { at: 5, dur: 1.5, ease: 'outCubic' }); // → jolt: kicks off at full speed (warn)
  // four texts in the same frame                                            → crowding + too many texts (hints)
  for (const pos of ['tl', 't', 'tr', 'br']) s.text(pos.toUpperCase(), { pos, at: 5.5, end: 9 });
  s.camera.breathe({ at: 6 });
  // 6.5–11.5 s: nothing arrives, draws or moves                             → dead air (hint)
  s.line([[33, 54], [58, 57]], { color: s.c.ice }).draw({ at: 11.5, dur: 0.35 }); // → drawing too fast (warn)
  const c = s.line([[44, 55], [47, 56.5]], { color: s.c.violet }).draw({ at: 13, dur: 1 });
  s.camera.follow(c, { at: 13, dur: 4, zoom: 6 }); //                        → follows past the draw (warn)
  s.counter({ to: 1200, unit: 'km', at: 16, dur: 4.5 }); //                  → still counting at the end (warn)
  s.line([[40, 54], [50, 54]], { color: s.c.mint }).draw({ at: 18.5, dur: 2.5 }); // → draws past the end (warn) + no end hold (warn)
  s.pin([45, 55.75], '', { at: 19.3 }); //                                   → arrives in the last second (warn)
  // signal (pins), ice, violet, mint                                        → more than one accent (hint)
};
