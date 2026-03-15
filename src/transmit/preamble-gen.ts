import { generateChirp } from '../dsp/chirp';
import { ResolvedConfig } from '../core/types';
import { PREAMBLE_SILENCE, PREAMBLE_CHIRP_DURATION, PREAMBLE_CHIRP_GAP } from '../core/constants';
import { FFTWrapper } from '../dsp/fft';

/**
 * Preamble and Postamble generation.
 */

export function generatePreamble(config: ResolvedConfig, sampleRate: number): Float32Array {
  const { ofdm } = config;
  const silence = new Float32Array(Math.floor(PREAMBLE_SILENCE * sampleRate));
  const chirpUp = generateChirp(ofdm.freqLow, ofdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, false);
  const chirpDown = generateChirp(ofdm.freqLow, ofdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, true);
  const gap = new Float32Array(Math.floor(PREAMBLE_CHIRP_GAP * sampleRate));

  // Structure: [Silence] -> [ChirpUp] -> [Gap] -> [ChirpUp] -> [Gap] -> [ChirpDown] -> [RefSymbol]
  
  // Reference symbol: All subcarriers activated
  const refSymbol = generateReferenceSymbol(config, sampleRate);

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
  const { ofdm } = config;
  const chirpDown = generateChirp(ofdm.freqLow, ofdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, true);
  const gap = new Float32Array(Math.floor(PREAMBLE_CHIRP_GAP * sampleRate));
  
  const totalLength = (chirpDown.length * 2) + gap.length;
  const postamble = new Float32Array(totalLength);

  let offset = 0;
  postamble.set(chirpDown, offset); offset += chirpDown.length;
  postamble.set(gap, offset); offset += gap.length;
  postamble.set(chirpDown, offset);

  return postamble;
}

function generateReferenceSymbol(config: ResolvedConfig, sampleRate: number): Float32Array {
  const { ofdm } = config;
  const fft = new FFTWrapper(ofdm.fftSize);
  const real = new Float32Array(ofdm.fftSize);
  const imag = new Float32Array(ofdm.fftSize);

  // Activate all subcarriers (data + pilot)
  const allSubcarriers = [...ofdm.pilotIndices, ...ofdm.dataSubcarrierIndices];
  for (const idx of allSubcarriers) {
    const carrierIdx = Math.round((ofdm.freqLow + idx * ofdm.subcarrierSpacing) / (sampleRate / ofdm.fftSize));
    if (carrierIdx < ofdm.fftSize / 2) {
      // Use pseudo-random phase to reduce PAPR
      const phase = Math.random() * 2 * Math.PI;
      real[carrierIdx] = Math.cos(phase);
      imag[carrierIdx] = Math.sin(phase);
    }
  }

  const symbol = fft.inverse(real, imag);
  
  // Adjust length to match symbol duration
  const requiredSamples = Math.floor(ofdm.symbolDuration * sampleRate);
  if (symbol.length > requiredSamples) {
    return symbol.slice(0, requiredSamples);
  } else {
    const result = new Float32Array(requiredSamples);
    result.set(symbol);
    return result;
  }
}
