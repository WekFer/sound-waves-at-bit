import { generateDualChirp, applyRaisedCosineTaper } from '../dsp/chirp';
import { ResolvedConfig } from '../core/types';
import { 
  PREAMBLE_SILENCE, 
  PREAMBLE_CHIRP_DURATION, 
  PREAMBLE_CHIRP_GAP,
  PREAMBLE_CHIRP_REPEATS,
  CALIBRATION_FREQ,
  CALIBRATION_DURATION,
  CALIBRATION_GAP_BEFORE
} from '../core/constants';
import { OFDMGenerator } from './ofdm-gen';
import { resolveHeaderConfig } from '../core/config';

/**
 * Preamble and Postamble generation.
 */

export function generatePreamble(
  config: ResolvedConfig, 
  sampleRate: number, 
  overrideCalibGap?: number,
  overrideChirpDuration?: number
): Float32Array {
  const hConfig = resolveHeaderConfig(sampleRate);
  const { ofdm: hOfdm } = hConfig;
  
  const chirpDuration = overrideChirpDuration !== undefined ? overrideChirpDuration : PREAMBLE_CHIRP_DURATION;
  const silence = new Float32Array(Math.floor(0.2 * sampleRate)); // Enforced 200ms silence
  const dualChirp = generateDualChirp(hOfdm.freqLow, hOfdm.freqHigh, chirpDuration, sampleRate);
  const gap = new Float32Array(Math.floor(PREAMBLE_CHIRP_GAP * sampleRate));

  // Structure: [Silence] -> 3x [DualChirp + Gap] -> [Header (next file)]
  const chirpTotalLength = (dualChirp.length + gap.length) * PREAMBLE_CHIRP_REPEATS;
  const totalLength = silence.length + chirpTotalLength;
  const preamble = new Float32Array(totalLength);

  let offset = 0;
  preamble.set(silence, offset); offset += silence.length;
  
  for (let i = 0; i < PREAMBLE_CHIRP_REPEATS; i++) {
    preamble.set(dualChirp, offset); offset += dualChirp.length;
    preamble.set(gap, offset); offset += gap.length;
  }

  return preamble;
}

export function generatePostamble(config: ResolvedConfig, sampleRate: number): Float32Array {
  const hConfig = resolveHeaderConfig(sampleRate);
  const { ofdm: hOfdm } = hConfig;
  const chirpDown = generateDualChirp(hOfdm.freqLow, hOfdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate);
  const gap = new Float32Array(Math.floor(PREAMBLE_CHIRP_GAP * sampleRate));
  const silence = new Float32Array(Math.floor(0.2 * sampleRate)); // Extra 200ms tail
  
  const totalLength = (chirpDown.length * 2) + gap.length + silence.length;
  const postamble = new Float32Array(totalLength);

  let offset = 0;
  postamble.set(chirpDown, offset); offset += chirpDown.length;
  postamble.set(gap, offset); offset += gap.length;
  postamble.set(chirpDown, offset); offset += chirpDown.length;
  postamble.set(silence, offset);

  return postamble;
}
