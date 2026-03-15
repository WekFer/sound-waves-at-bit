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
    
    // 1. Inverse FFT
    const timeSamples = this.fft.inverse(real, imag);
    
    // 2. Adjust to exact symbol duration
    const symSamples = Math.floor(ofdm.symbolDuration * sampleRate);
    const croppedSamples = new Float32Array(symSamples);
    croppedSamples.set(timeSamples.slice(0, symSamples));

    // 3. Add Cyclic Prefix
    const cpSamples = Math.floor(ofdm.guardInterval * sampleRate);
    const totalSamples = symSamples + cpSamples;
    const result = new Float32Array(totalSamples);
    
    // Copy the end of the symbol to the beginning of the CP
    result.set(croppedSamples.slice(symSamples - cpSamples), 0);
    // Copy the symbol
    result.set(croppedSamples, cpSamples);

    // 4. Apply Tapering
    const taperSamples = Math.floor(TAPER_DURATION * sampleRate);
    applyRaisedCosineTaper(result, taperSamples);

    return result;
  }
}
