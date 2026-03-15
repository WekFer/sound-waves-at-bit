import { ResolvedConfig } from '../core/types';
import { FFTWrapper } from '../dsp/fft';

/**
 * M-FSK Demodulator.
 * Maps subcarrier energy patterns back to bits.
 */
export class Demodulator {
  private fft: FFTWrapper;

  constructor(private config: ResolvedConfig) {
    this.fft = new FFTWrapper(config.ofdm.fftSize);
  }

  /**
   * Demodulates a single OFDM symbol.
   * Returns bits and soft-decision info (optional).
   */
  public demodulate(samples: Float32Array, sampleRate: number, equalizationMagnitudes?: Float32Array): { bits: Uint8Array; confidences: Float32Array } {
    const { ofdm } = this.config;
    const { fskGroupSize, numDataGroups, grayTable, bitsPerSymbol } = ofdm;
    const bitsPerGroup = Math.log2(fskGroupSize);
    const bitStream = new Uint8Array(bitsPerSymbol);
    const confidences = new Float32Array(numDataGroups);

    // Exact single-bin DFT (Goertzel/Dot Product) for the precise frequencies
    // over exactly the core symbol length (which guarantees orthogonality).
    const getEnergyAtFreq = (freq: number): number => {
      let re = 0;
      let im = 0;
      const phaseStride = (2 * Math.PI * freq) / sampleRate;
      for (let i = 0; i < samples.length; i++) {
        const phase = i * phaseStride;
        re += samples[i] * Math.cos(phase);
        im -= samples[i] * Math.sin(phase);
      }
      return Math.sqrt(re * re + im * im);
    };

    for (let g = 0; g < numDataGroups; g++) {
      let maxEnergy = -1;
      let winningValue = 0;
      const groupEnergies: number[] = [];

      for (let i = 0; i < fskGroupSize; i++) {
        const subIdx = ofdm.dataSubcarrierIndices[g * fskGroupSize + i];
        const freq = ofdm.freqLow + subIdx * ofdm.subcarrierSpacing;
        
        let energy = getEnergyAtFreq(freq);
        
        // Equalization (Optional/Simplistic)
        if (equalizationMagnitudes) { /* Not implemented fully for exact DFT */ }
        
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
