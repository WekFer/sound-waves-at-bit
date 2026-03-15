/**
 * Chirp signal generation and detection.
 */

/**
 * Generates a linear chirp signal.
 * s(t) = sin(2 * pi * (f_low * t + (f_high - f_low) / (2 * T) * t^2))
 */
export function generateChirp(
  fLow: number,
  fHigh: number,
  duration: number,
  sampleRate: number,
  isReverse: boolean = false
): Float32Array {
  const numSamples = Math.floor(duration * sampleRate);
  const samples = new Float32Array(numSamples);
  
  const startFreq = isReverse ? fHigh : fLow;
  const endFreq = isReverse ? fLow : fHigh;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * (startFreq * t + (endFreq - startFreq) / (2 * duration) * t * t);
    samples[i] = Math.sin(phase);
  }

  return samples;
}

/**
 * Cross-correlation between signal and template.
 * Used for chirp detection.
 */
export function crossCorrelate(signal: Float32Array, template: Float32Array): Float32Array {
  const n = signal.length;
  const m = template.length;
  const result = new Float32Array(n - m + 1);

  for (let i = 0; i <= n - m; i++) {
    let sum = 0;
    for (let j = 0; j < m; j++) {
      sum += signal[i + j] * template[j];
    }
    result[i] = sum;
  }

  return result;
}

/**
 * Find the peak in a correlation result.
 */
export function findPeak(correlation: Float32Array): { index: number; value: number } {
  let maxValue = -Infinity;
  let maxIndex = -1;

  for (let i = 0; i < correlation.length; i++) {
    const val = Math.abs(correlation[i]);
    if (val > maxValue) {
      maxValue = val;
      maxIndex = i;
    }
  }

  return { index: maxIndex, value: maxValue };
}
