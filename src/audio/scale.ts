// Combo pitch ladder (pure, tested in Node). Hit voices keep their timbre per material and only
// move in pitch: combo 1→9 climbs the C-major pentatonic C4 D4 E4 G4 A4 C5 D5 E5 G5 (the same
// pitch classes as the A-minor music bed), one octave higher during PRISM OVERDRIVE.

/** semitones above C4 for combo 1..9 */
export const PENTA_LADDER = [0, 2, 4, 7, 9, 12, 14, 16, 19] as const;
export const C4_MIDI = 60;

/** semitone offset for a combo (0 = no combo yet → C4), +12 in fever */
export function comboSemis(combo: number, fever: boolean): number {
  const i = Math.max(1, Math.min(PENTA_LADDER.length, combo | 0)) - 1;
  return PENTA_LADDER[i]! + (fever ? 12 : 0);
}

/**
 * Loudness normalisation: higher notes read louder, so gain falls ~3 dB per octave of offset.
 * Never above 1 → the ladder can't make hits louder as the combo climbs.
 */
export function comboGain(semis: number): number {
  return Math.min(1, Math.pow(10, (-3 * Math.max(0, semis) / 12) / 20));
}
