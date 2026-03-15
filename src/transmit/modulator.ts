import { ResolvedConfig } from '../core/types';

/**
 * M-FSK Modulator.
 * Maps bits to subcarrier activation patterns.
 */
export class Modulator {
  constructor(private config: ResolvedConfig) {}

  /**
   * Modulates bits into subcarrier magnitude/phase patterns for one symbol.
   */
  modulate(bits: Uint8Array): { real: Float32Array; imag: Float32Array } {
    const { ofdm } = this.config;
    const real = new Float32Array(ofdm.fftSize);
    const imag = new Float32Array(ofdm.fftSize);

    // 1. Pilot subcarriers
    for (const idx of ofdm.pilotIndices) {
      this.setCarrier(real, imag, idx, 1, 0); // Active with phase 0 (or random)
    }

    // 2. Data subcarriers (M-FSK)
    const bitStream = this.toBitArray(bits);
    const { fskGroupSize, numDataGroups, grayTable } = ofdm;
    const bitsPerGroup = Math.log2(fskGroupSize);

    for (let g = 0; g < numDataGroups; g++) {
      const groupBits = bitStream.slice(g * bitsPerGroup, (g + 1) * bitsPerGroup);
      const groupValue = this.fromGrayBits(groupBits, grayTable);
      
      const subcarrierIndex = ofdm.dataSubcarrierIndices[g * fskGroupSize + groupValue];
      // Generate pseudo-random phase to reduce PAPR
      const phase = Math.random() * 2 * Math.PI;
      this.setCarrier(real, imag, subcarrierIndex, 1, phase);
    }

    return { real, imag };
  }

  private setCarrier(real: Float32Array, imag: Float32Array, index: number, magnitude: number, phase: number): void {
    const { ofdm } = this.config;
    // Map ofdm index to FFT bin
    const freq = ofdm.freqLow + index * ofdm.subcarrierSpacing;
    // We assume sampleRate is provided during encoding, but for now we need it to map to FFT bin.
    // Wait, the modulator needs to know the target sampleRate to map frequency to bin.
    // Or we can return "frequency patterns" and let ofdm-gen handle it?
    // Let's pass sampleRate to modulate.
  }

  /**
   * Helper to set carrier by frequency.
   */
  public setCarrierByBin(real: Float32Array, imag: Float32Array, bin: number, magnitude: number, phase: number): void {
    if (bin < real.length / 2) {
      real[bin] = magnitude * Math.cos(phase);
      imag[bin] = magnitude * Math.sin(phase);
    }
  }

  private toBitArray(data: Uint8Array): Uint8Array {
    const bits = new Uint8Array(data.length * 8);
    for (let i = 0; i < data.length; i++) {
      for (let j = 0; j < 8; j++) {
        bits[i * 8 + (7 - j)] = (data[i] >> j) & 1;
      }
    }
    return bits;
  }

  private fromGrayBits(bits: Uint8Array, grayTable: number[][]): number {
    for (let i = 0; i < grayTable.length; i++) {
      let match = true;
      for (let j = 0; j < bits.length; j++) {
        if (grayTable[i][j] !== bits[j]) {
          match = false;
          break;
        }
      }
      if (match) return i;
    }
    return 0;
  }
}
