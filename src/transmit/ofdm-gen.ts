import { FFTWrapper } from '../dsp/fft';
import { applyRaisedCosineTaper } from '../dsp/window';
import { ResolvedConfig } from '../core/types';
import { TAPER_DURATION } from '../core/constants';

/**
 * OFDM Signal Generator.
 * Handles IFFT, Cyclic Prefix, and Tapering.
 */
export class OFDMGenerator {
  private fft: FFTWrapper;

  constructor(private config: ResolvedConfig) {
    this.fft = new FFTWrapper(config.ofdm.fftSize);
  }

  /**
   * Generates a time-domain OFDM symbol from complex spectrum.
   */
  generateSymbol(real: Float32Array, imag: Float32Array, sampleRate: number): Float32Array {
    const { ofdm } = this.config;
    
    // 1. Direct Sine Wave Synthesis
    // This perfectly represents the requested active subcarriers without truncation spectral leakage.
    const symSamples = Math.floor(ofdm.symbolDuration * sampleRate);
    const croppedSamples = new Float32Array(symSamples);
    
    // Extract active frequencies from complex bin array
    let activeBins = 0;
    for (let bin = 0; bin < ofdm.fftSize / 2; bin++) {
      const re = real[bin];
      const im = imag[bin];
      if (re !== 0 || im !== 0) {
        activeBins++;
        // Magnitude and phase for exactly this frequency
        const magnitude = Math.sqrt(re * re + im * im);
        const phase = Math.atan2(im, re);
        const freq = bin * (sampleRate / ofdm.fftSize);
        
        const phaseStride = (2 * Math.PI * freq) / sampleRate;
        for (let i = 0; i < symSamples; i++) {
          croppedSamples[i] += magnitude * Math.cos(i * phaseStride + phase);
        }
      }
    }
    console.log(`[OFDMGen] Synthesized ${activeBins} active subcarriers.`);
    console.log(`[OFDMGen] First 5 samples:`, croppedSamples.slice(0, 5));
    
    // Normalize if needed, though typically magnitudes map to amplitude directly.

    // 2. Add Cyclic Prefix
    const cpSamples = Math.floor(ofdm.guardInterval * sampleRate);
    const totalSamples = symSamples + cpSamples;
    const result = new Float32Array(totalSamples);
    
    // Copy the end of the symbol to the beginning of the CP
    result.set(croppedSamples.slice(symSamples - cpSamples), 0);
    // Copy the symbol
    result.set(croppedSamples, cpSamples);

    // 3. Apply Tapering
    const taperSamples = Math.floor(TAPER_DURATION * sampleRate);
    applyRaisedCosineTaper(result, taperSamples);

    return result;
  }
}
