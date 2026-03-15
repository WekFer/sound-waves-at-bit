/**
 * Window functions for DSP.
 */

/**
 * Hann window
 */
export function hannWindow(size: number): Float32Array {
  const window = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
  }
  return window;
}

/**
 * Raised Cosine Taper
 * Applies smooth transitions at the beginning and end of a signal.
 */
export function applyRaisedCosineTaper(signal: Float32Array, taperSize: number): void {
  const n = signal.length;
  if (taperSize * 2 > n) return;

  for (let i = 0; i < taperSize; i++) {
    const scale = 0.5 * (1 - Math.cos((Math.PI * i) / taperSize));
    signal[i] *= scale;
    signal[n - 1 - i] *= scale;
  }
}
