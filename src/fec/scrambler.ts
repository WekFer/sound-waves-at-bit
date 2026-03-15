import { SCRAMBLER_SEED } from '../core/constants';

/**
 * Scrambler using a 16-bit LFSR.
 * Ensures frequency energy is evenly distributed.
 */
export class Scrambler {
  private state: number;

  constructor(seed: number = SCRAMBLER_SEED) {
    this.state = seed || 0xACE1;
  }

  /**
   * Generates next pseudo-random byte.
   */
  nextByte(): number {
    let byte = 0;
    for (let i = 0; i < 8; i++) {
      // LFSR: x^16 + x^14 + x^13 + x^11 + 1
      const bit = ((this.state >> 0) ^ (this.state >> 2) ^ (this.state >> 3) ^ (this.state >> 5)) & 1;
      this.state = (this.state >> 1) | (bit << 15);
      byte = (byte << 1) | bit;
    }
    return byte;
  }

  /**
   * Processes data (XOR with PRBS). Same for scramble and descramble.
   */
  process(data: Uint8Array): Uint8Array {
    const result = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      result[i] = data[i] ^ this.nextByte();
    }
    return result;
  }
}
