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

  private config: ResolvedConfig;
  constructor(config: ResolvedConfig) {
    this.config = config;
    this.fft = new FFTWrapper(config.ofdm.fftSize);
  }

  /**
   * Generates a time-domain OFDM symbol from lists of frequencies, magnitudes, and phases using IFFT.
   */
  public generateFromFreqs(freqs: number[], magnitudes: number[], phases: number[], sampleRate: number): Float32Array {
    const { ofdm } = this.config;
    const real = new Float32Array(ofdm.fftSize);
    const imag = new Float32Array(ofdm.fftSize);

    const binSize = sampleRate / ofdm.fftSize;

    for (let k = 0; k < freqs.length; k++) {
      const freq = freqs[k];
      const mag = magnitudes[k];
      const phase = phases[k];
      
      // Map frequency to exact FFT bin
      const bin = Math.round(freq / binSize);
      if (bin >= 0 && bin < ofdm.fftSize) {
          // X[k] = mag * exp(j * phase)
          real[bin] += mag * Math.cos(phase);
          imag[bin] += mag * Math.sin(phase);
          
          // Hermitian symmetry for real signal? 
          // Actually fft.js.inverse expects complex data and returns real if we use fromComplexArray correctly?
          // For a real signal in time domain, X[k] = conj(X[N-k])
          if (bin > 0 && bin < ofdm.fftSize / 2) {
              const mirrorBin = ofdm.fftSize - bin;
              real[mirrorBin] += mag * Math.cos(-phase);
              imag[mirrorBin] += mag * Math.sin(-phase);
          }
      }
    }

    const timeDomain = this.fft.inverse(real, imag);
    
    // Normalization to prevent clipping
    // After 1/N scaling in IFFT, each carrier with magnitude 1.0 has amplitude 2/N.
    // Total peak is roughly sqrt(N_active) * (2/N). 
    // We want peak ≈ 0.8, so scale by 0.8 / [sqrt(N_active) * (2/N)] = 0.4 * N / sqrt(N_active)
    const activeSubcarriers = freqs.length;
    if (activeSubcarriers > 0) {
      const scale = (0.4 * ofdm.fftSize) / Math.sqrt(activeSubcarriers);
      for (let i = 0; i < timeDomain.length; i++) {
        timeDomain[i] *= scale;
      }
    }
    
    return this.assembleSymbol(timeDomain, sampleRate);
  }

  generateSymbol(real: Float32Array, imag: Float32Array, sampleRate: number): Float32Array {
    const { ofdm } = this.config;
    
    // Ensure Hermitian symmetry for real output if only first half is provided
    for (let bin = 1; bin < ofdm.fftSize / 2; bin++) {
      const mirrorBin = ofdm.fftSize - bin;
      real[mirrorBin] = real[bin];
      imag[mirrorBin] = -imag[bin];
    }

    const timeDomain = this.fft.inverse(real, imag);
    
    let activeSubcarriers = 0;
    for (let bin = 0; bin < ofdm.fftSize / 2; bin++) {
        if (real[bin] !== 0 || imag[bin] !== 0) activeSubcarriers++;
    }

    if (activeSubcarriers > 0) {
        const scale = (0.4 * ofdm.fftSize) / Math.sqrt(activeSubcarriers);
        for (let i = 0; i < timeDomain.length; i++) {
          timeDomain[i] *= scale;
        }
    }
    
    return this.assembleSymbol(timeDomain, sampleRate);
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
