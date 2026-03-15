import { ResolvedConfig } from '../core/types';
import { FFTWrapper } from '../dsp/fft';

/**
 * Channel Estimator and Equalizer.
 * Uses reference symbols and pilots to compensate for channel effects.
 */
export class ChannelEstimator {
  private channelGain: Float32Array;
  private fft: FFTWrapper;

  private config: ResolvedConfig;
  constructor(config: ResolvedConfig) {
    this.config = config;
    this.fft = new FFTWrapper(config.ofdm.fftSize);
    this.channelGain = new Float32Array(config.ofdm.fftSize).fill(1.0);
  }

  /**
   * Estimates channel gain using a reference symbol.
   * H[k] = Y[k] / X[k]
   */
  public estimateFromReference(samples: Float32Array, sampleRate: number): void {
    const { ofdm } = this.config;
    const { real, imag } = this.fft.forward(samples);
    const magnitudes = this.fft.magnitude(real, imag);

    const binSize = sampleRate / ofdm.fftSize;
    const allIndices = [...ofdm.pilotIndices, ...ofdm.dataSubcarrierIndices];
    
    for (const idx of allIndices) {
      const freq = ofdm.freqLow + idx * ofdm.subcarrierSpacing;
      const bin = Math.round(freq / binSize);
      if (bin < magnitudes.length) {
        this.channelGain[bin] = magnitudes[bin];
      }
    }

    // Interpolate missing bins? For OFDM usually we just use the bins we need.
  }

  /**
   * Applies equalization to received magnitudes.
   */
  public equalize(magnitudes: Float32Array): Float32Array {
    const equalized = new Float32Array(magnitudes.length);
    for (let i = 0; i < magnitudes.length; i++) {
      equalized[i] = magnitudes[i] / (this.channelGain[i] || 1.0);
    }
    return equalized;
  }

  /**
   * Estimates SNR for a group of subcarriers.
   */
  public estimateSNR(magnitudes: Float32Array, activeIndex: number, noiseIndices: number[]): number {
    const signalPower = magnitudes[activeIndex] ** 2;
    let noisePower = 0;
    for (const idx of noiseIndices) {
      noisePower += magnitudes[idx] ** 2;
    }
    noisePower /= noiseIndices.length;

    if (noisePower === 0) return 40; // High SNR cap
    const snr = 10 * Math.log10(signalPower / noisePower);
    return snr;
  }
}
