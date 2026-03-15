/**
 * Simple Resampler / Sample Rate Compensator.
 * Used to handle clock drift between tx and rx.
 */
export class Resampler {
  /**
   * Resamples a buffer by a given ratio using linear interpolation.
   * ratio > 1 means expanding (slowing down), ratio < 1 means shrinking (speeding up).
   */
  public static resample(samples: Float32Array, ratio: number): Float32Array {
    if (Math.abs(ratio - 1.0) < 0.00001) return samples;

    const newLength = Math.floor(samples.length * ratio);
    const result = new Float32Array(newLength);

    for (let i = 0; i < newLength; i++) {
      const srcIdx = i / ratio;
      const idxL = Math.floor(srcIdx);
      const idxR = Math.min(samples.length - 1, idxL + 1);
      const frac = srcIdx - idxL;

      result[i] = (1 - frac) * samples[idxL] + frac * samples[idxR];
    }

    return result;
  }
}
