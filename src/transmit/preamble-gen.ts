import { generateChirp } from '../dsp/chirp';
import { ResolvedConfig } from '../core/types';
import { PREAMBLE_SILENCE, PREAMBLE_CHIRP_DURATION, PREAMBLE_CHIRP_GAP } from '../core/constants';
import { OFDMGenerator } from './ofdm-gen';
import { resolveHeaderConfig } from '../core/config';

/**
 * Preamble and Postamble generation.
 */

export function generatePreamble(config: ResolvedConfig, sampleRate: number): Float32Array {
  const hConfig = resolveHeaderConfig(sampleRate);
  const { ofdm: hOfdm } = hConfig;
  const silence = new Float32Array(Math.floor(PREAMBLE_SILENCE * sampleRate));
  const chirpUp = generateChirp(hOfdm.freqLow, hOfdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, false);
  const chirpDown = generateChirp(hOfdm.freqLow, hOfdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, true);
  const gap = new Float32Array(Math.floor(PREAMBLE_CHIRP_GAP * sampleRate));

  // Structure: [Silence] -> [ChirpUp] -> [Gap] -> [ChirpUp] -> [Gap] -> [ChirpDown] -> [RefSymbol]
  const refSymbol = generateReferenceSymbol(sampleRate);

  const totalLength = silence.length + (chirpUp.length * 2) + chirpDown.length + (gap.length * 2) + refSymbol.length;
  const preamble = new Float32Array(totalLength);

  let offset = 0;
  preamble.set(silence, offset); offset += silence.length;
  preamble.set(chirpUp, offset); offset += chirpUp.length;
  preamble.set(gap, offset); offset += gap.length;
  preamble.set(chirpUp, offset); offset += chirpUp.length;
  preamble.set(gap, offset); offset += gap.length;
  preamble.set(chirpDown, offset); offset += chirpDown.length;
  preamble.set(refSymbol, offset);

  return preamble;
}

export function generatePostamble(config: ResolvedConfig, sampleRate: number): Float32Array {
  const hConfig = resolveHeaderConfig(sampleRate);
  const { ofdm: hOfdm } = hConfig;
  const chirpDown = generateChirp(hOfdm.freqLow, hOfdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, true);
  const gap = new Float32Array(Math.floor(PREAMBLE_CHIRP_GAP * sampleRate));
  
  const totalLength = (chirpDown.length * 2) + gap.length;
  const postamble = new Float32Array(totalLength);

  let offset = 0;
  postamble.set(chirpDown, offset); offset += chirpDown.length;
  postamble.set(gap, offset); offset += gap.length;
  postamble.set(chirpDown, offset);

  return postamble;
}

function generateReferenceSymbol(sampleRate: number): Float32Array {
  const headerConfig = resolveHeaderConfig();
  const { ofdm } = headerConfig;
  const ofdmGen = new OFDMGenerator(headerConfig);

  const freqs: number[] = [];
  const magnitudes: number[] = [];
  const phases: number[] = [];

  // Activate all subcarriers (data + pilot)
  const allSubcarriers = [...ofdm.pilotIndices, ...ofdm.dataSubcarrierIndices];
  for (const idx of allSubcarriers) {
    freqs.push(ofdm.freqLow + idx * ofdm.subcarrierSpacing);
    magnitudes.push(1.0);
    phases.push(0.0); // Keep phase 0 for reference if needed, or random
  }

  return ofdmGen.generateFromFreqs(freqs, magnitudes, phases, sampleRate);
}
