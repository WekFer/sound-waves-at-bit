/**
 * Chirp signal generation and detection.
 */
export { applyRaisedCosineTaper } from './window';
import { applyRaisedCosineTaper } from './window';
import { FFTWrapper } from './fft';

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
 * Generates a windowed chirp signal.
 */
export function generateWindowedChirp(
  fLow: number,
  fHigh: number,
  duration: number,
  sampleRate: number,
  isReverse: boolean = false,
  taperDuration: number = 0.002
): Float32Array {
  const samples = generateChirp(fLow, fHigh, duration, sampleRate, isReverse);
  const taperSamples = Math.floor(taperDuration * sampleRate);
  applyRaisedCosineTaper(samples, taperSamples);
  return samples;
}

/**
 * Generates a dual chirp (up + down叠加).
 */
export function generateDualChirp(
  fLow: number,
  fHigh: number,
  duration: number,
  sampleRate: number,
  taperDuration: number = 0.002
): Float32Array {
  const up = generateWindowedChirp(fLow, fHigh, duration, sampleRate, false, taperDuration);
  const down = generateWindowedChirp(fLow, fHigh, duration, sampleRate, true, taperDuration);
  
  const combined = new Float32Array(up.length);
  for (let i = 0; i < up.length; i++) {
    combined[i] = (up[i] + down[i]) * 0.5;
  }
  return combined;
}

/**
 * Cross-correlation between signal and template.
 * Used for chirp detection.
 */
export function crossCorrelate(signal: Float32Array, template: Float32Array): Float32Array {
  const n = signal.length;
  const m = template.length;
  const result = new Float32Array(Math.max(0, n - m + 1));
  if (result.length === 0) return result;

  // 1. Template Energy
  let templateEnergy = 0;
  for (let j = 0; j < m; j++) {
    templateEnergy += template[j] * template[j];
  }
  if (templateEnergy === 0) return result;
  const templateNorm = Math.sqrt(templateEnergy);

  // 2. Initial Window Energy
  let windowEnergy = 0;
  for (let j = 0; j < m; j++) {
    windowEnergy += signal[j] * signal[j];
  }

  // 3. Sliding Window
  for (let i = 0; i <= n - m; i++) {
    let dotProduct = 0;
    for (let j = 0; j < m; j++) {
      dotProduct += signal[i + j] * template[j];
    }
    
    const denom = Math.sqrt(Math.max(0, windowEnergy)) * templateNorm;
    // Stability: If window energy is extremely low (silence), NCC is effectively 0
    // Use a slightly higher threshold than 1e-10 to avoid noise-floor explosions
    const ncc = denom > 1e-6 ? dotProduct / denom : 0;
    result[i] = ncc;

    // Update window energy for next step
    if (i < n - m) {
      windowEnergy = windowEnergy - (signal[i] * signal[i]) + (signal[i + m] * signal[i + m]);
      // Precision fix for floating point accumulation
      if (windowEnergy < 0) windowEnergy = 0;
    }
  }

  return result;
}

/**
 * FFT-based cross-correlation.
 * O(L log L) vs O(N*M) - much faster for large templates.
 */
export function crossCorrelateFFT(signal: Float32Array, template: Float32Array): Float32Array {
    const n = signal.length;
    const m = template.length;
    const totalLen = n + m - 1;
    let fftSize = 1;
    while (fftSize < totalLen) fftSize <<= 1;

    const fft = new FFTWrapper(fftSize);
    
    // 1. FFT of signal
    const sFFT = fft.forward(signal);
    
    // 2. FFT of reversed template
    const tRev = new Float32Array(m);
    for (let i = 0; i < m; i++) tRev[i] = template[m - 1 - i];
    const tFFT = fft.forward(tRev);
    
    // 3. Convolution: FFT(s) * FFT(t_rev)
    const rReal = new Float32Array(fftSize);
    const rImag = new Float32Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
        rReal[i] = sFFT.real[i] * tFFT.real[i] - sFFT.imag[i] * tFFT.imag[i];
        rImag[i] = sFFT.real[i] * tFFT.imag[i] + sFFT.imag[i] * tFFT.real[i];
    }
    
    const conv = fft.inverse(rReal, rImag);
    
    // 4. Dot product at lag i is conv[i + m - 1]
    const resultLen = Math.max(0, n - m + 1);
    const result = new Float32Array(resultLen);
    for (let i = 0; i < resultLen; i++) {
        result[i] = conv[i + m - 1];
    }

    // NCC Normalization
    let templateEnergy = 0;
    for (let j = 0; j < m; j++) templateEnergy += template[j] * template[j];
    const templateNorm = Math.sqrt(templateEnergy);

    let windowEnergy = 0;
    for (let j = 0; j < m; j++) {
        if (j < n) windowEnergy += signal[j] * signal[j];
    }

    for (let i = 0; i < resultLen; i++) {
        const dotProduct = result[i];
        const denom = Math.sqrt(Math.max(0, windowEnergy)) * templateNorm;
        result[i] = denom > 1e-6 ? dotProduct / denom : 0;
        
        if (i < resultLen - 1) {
            windowEnergy = windowEnergy - (signal[i] * signal[i]) + (signal[i + m] * signal[i + m]);
            if (windowEnergy < 0) windowEnergy = 0;
        }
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
