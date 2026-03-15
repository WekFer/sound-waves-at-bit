// @ts-ignore
import FFT from 'fft.js';

export interface FFTResult {
  real: Float32Array;
  imag: Float32Array;
}

/**
 * Wrapper for FFT operations.
 */
export class FFTWrapper {
  private fft: any;
  private size: number;
  private out: Float32Array;

  constructor(size: number) {
    this.size = size;
    this.fft = new FFT(size);
    this.out = this.fft.createComplexArray();
  }

  /**
   * Forward FFT: Real signal -> Complex spectrum
   */
  forward(input: Float32Array): FFTResult {
    const complexInput = this.fft.createComplexArray();
    for (let i = 0; i < this.size; i++) {
      if (i < input.length) {
        complexInput[i * 2] = input[i];
      } else {
        complexInput[i * 2] = 0.0;
      }
      complexInput[i * 2 + 1] = 0.0;
    }
    
    this.fft.transform(this.out, complexInput);

    const real = new Float32Array(this.size);
    const imag = new Float32Array(this.size);

    for (let i = 0; i < this.size; i++) {
      real[i] = this.out[2 * i];
      imag[i] = this.out[2 * i + 1];
    }

    return { real, imag };
  }

  /**
   * Inverse FFT: Complex spectrum -> Real signal
   */
  inverse(real: Float32Array, imag: Float32Array): Float32Array {
    const complexInput = this.fft.createComplexArray();
    for (let i = 0; i < this.size; i++) {
      complexInput[2 * i] = real[i];
      complexInput[2 * i + 1] = imag[i];
    }

    const complexOutput = this.fft.createComplexArray();
    this.fft.inverseTransform(complexOutput, complexInput);

    const res = this.fft.fromComplexArray(complexOutput);
    // fft.js inverseTransform does not scale by size, we must do it manually
    for (let i = 0; i < res.length; i++) {
      res[i] /= this.size;
    }
    return res;
  }

  /**
   * Calculates magnitude spectrum
   */
  magnitude(real: Float32Array, imag: Float32Array): Float32Array {
    const mag = new Float32Array(this.size);
    for (let i = 0; i < this.size; i++) {
      mag[i] = Math.sqrt(real[i] * real[i] + imag[i] * imag[i]);
    }
    return mag;
  }
}
