import { ResolvedConfig } from '../core/types';
import { FFTWrapper } from '../dsp/fft';
import { hannWindow } from '../dsp/window';

/**
 * M-FSK Demodulator.
 * Maps subcarrier energy patterns back to bits.
 */
export class Demodulator {
  private fft: FFTWrapper;

  private config: ResolvedConfig;
  private window: Float32Array;

  constructor(config: ResolvedConfig) {
    this.config = config;
    this.fft = new FFTWrapper(config.ofdm.fftSize);
    this.window = hannWindow(config.ofdm.fftSize);
  }

  /**
   * Demodulates a single OFDM symbol.
   * Returns bits and soft-decision info (optional).
   */
  public demodulate(samples: Float32Array, sampleRate: number, useWindow: boolean = false, equalizationMagnitudes?: Float32Array): { bits: Uint8Array; confidences: Float32Array } {
    const { ofdm } = this.config;
    const { fskGroupSize, numDataGroups, grayTable, bitsPerSymbol } = ofdm;
    const bitsPerGroup = Math.log2(fskGroupSize);
    const bitStream = new Uint8Array(bitsPerSymbol);
    const confidences = new Float32Array(numDataGroups);

    // Apply Hann window to reduce spectral leakage if requested
    let processedSamples = samples;
    if (useWindow) {
        const window = hannWindow(samples.length); 
        const windowed = new Float32Array(samples.length);
        for (let i = 0; i < samples.length; i++) {
            windowed[i] = samples[i] * window[i];
        }
        processedSamples = windowed;
    }

    // Single FFT for the whole symbol
    const { real, imag } = this.fft.forward(processedSamples);
    const magnitudes = this.fft.magnitude(real, imag);
    
    const binSize = sampleRate / ofdm.fftSize;

    for (let g = 0; g < numDataGroups; g++) {
      let maxEnergy = -1;
      let winningValue = 0;
      const groupEnergies: number[] = [];

      for (let i = 0; i < fskGroupSize; i++) {
        const subIdx = ofdm.dataSubcarrierIndices[g * fskGroupSize + i];
        const freq = ofdm.freqLow + subIdx * ofdm.subcarrierSpacing;
        
        const bin = Math.round(freq / binSize);
        let energy = (bin >= 0 && bin < magnitudes.length) ? magnitudes[bin] : 0;
        
        // Equalization
        if (equalizationMagnitudes) {
           energy /= (equalizationMagnitudes[bin] || 1.0);
        }
        
        groupEnergies.push(energy);

        if (energy > maxEnergy) {
          maxEnergy = energy;
          winningValue = i;
        }
      }

      // Gray decode bits
      const winningBits = grayTable[winningValue];
      for (let b = 0; b < bitsPerGroup; b++) {
        bitStream[g * bitsPerGroup + b] = winningBits[b];
      }

      // Confidence (simple SNR estimate: max vs mean noise)
      const noise = (groupEnergies.reduce((a, b) => a + b, 0) - maxEnergy) / (fskGroupSize - 1 || 1);
      confidences[g] = noise === 0 ? 1.0 : Math.min(1.0, maxEnergy / (maxEnergy + noise));
    }

    return { bits: bitStream, confidences };
  }
}
