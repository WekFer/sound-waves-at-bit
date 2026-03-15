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
  /**
   * Generates a time-domain OFDM symbol from lists of frequencies, magnitudes, and phases.
   */
  public generateFromFreqs(freqs: number[], magnitudes: number[], phases: number[], sampleRate: number): Float32Array {
    const { ofdm } = this.config;
    const coreSamples = Math.floor(ofdm.symbolDuration * sampleRate);
    const result = new Float32Array(coreSamples);

    for (let k = 0; k < freqs.length; k++) {
      const freq = freqs[k];
      const mag = magnitudes[k];
      const phase = phases[k];
      const phaseStride = (2 * Math.PI * freq) / sampleRate;

      for (let i = 0; i < coreSamples; i++) {
        result[i] += mag * Math.cos(i * phaseStride + phase);
      }
    }
    
    // Normalization to prevent clipping
    // The peak of a sum of N sine waves is N. 
    // A safer normalization for OFDM is 1/sqrt(N) or slightly less to utilize range.
    const numSubcarriers = freqs.length;
    if (numSubcarriers > 0) {
      const scale = 0.8 / Math.sqrt(numSubcarriers);
      for (let i = 0; i < result.length; i++) {
        result[i] *= scale;
      }
    }
    
    return this.assembleSymbol(result, sampleRate);
  }

  generateSymbol(real: Float32Array, imag: Float32Array, sampleRate: number): Float32Array {
    const { ofdm } = this.config;
    const coreSamples = Math.floor(ofdm.symbolDuration * sampleRate);
    const result = new Float32Array(coreSamples);
    let activeSubcarriers = 0;
    
    for (let bin = 0; bin < ofdm.fftSize / 2; bin++) {
      const re = real[bin];
      const im = imag[bin];
      if (re !== 0 || im !== 0) {
        activeSubcarriers++;
        const magnitude = Math.sqrt(re * re + im * im);
        const phase = Math.atan2(im, re);
        const freq = bin * (sampleRate / ofdm.fftSize);
        const phaseStride = (2 * Math.PI * freq) / sampleRate;
        for (let i = 0; i < coreSamples; i++) {
          result[i] += magnitude * Math.cos(i * phaseStride + phase);
        }
      }
    }

    if (activeSubcarriers > 0) {
        const scale = 0.8 / Math.sqrt(activeSubcarriers);
        for (let i = 0; i < result.length; i++) {
          result[i] *= scale;
        }
    }
    
    return this.assembleSymbol(result, sampleRate);
  }

  private assembleSymbol(coreSamples: Float32Array, sampleRate: number): Float32Array {
    const { ofdm } = this.config;
    const cpSamples = Math.floor(ofdm.guardInterval * sampleRate);
    const totalSamples = coreSamples.length + cpSamples;
    const result = new Float32Array(totalSamples);
    
    // Cyclic Prefix
    result.set(coreSamples.slice(coreSamples.length - cpSamples), 0);
    result.set(coreSamples, cpSamples);

    // Tapering
    const taperSamples = Math.floor(TAPER_DURATION * sampleRate);
    applyRaisedCosineTaper(result, taperSamples);

    return result;
  }
}
