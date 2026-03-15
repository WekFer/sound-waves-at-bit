/**
 * 2D Interleaver.
 * Spreads continuous bits across different time and frequency positions.
 */
export class Interleaver {
  /**
   * Interleaves bits.
   * Input: Bits ordered by frequency first (within a symbol).
   * Output: Bits reordered to maximize distance between adjacent input bits.
   */
  static interleave(data: Uint8Array, numRows: number, numCols: number): Uint8Array {
    const totalBits = data.length * 8;
    const capacity = numRows * numCols;
    if (totalBits > capacity) {
      throw new Error(`Interleaver capacity exceeded: ${totalBits} > ${capacity}`);
    }

    const bits = new Uint8Array(capacity);
    for (let i = 0; i < data.length; i++) {
      for (let j = 0; j < 8; j++) {
        bits[i * 8 + (7 - j)] = (data[i] >> j) & 1;
      }
    }

    const interleavedBits = new Uint8Array(capacity);
    // Write by column (time priority), Read by row (frequency priority)
    // Or vice versa. The goal is to separate adjacent bits.
    for (let col = 0; col < numCols; col++) {
      for (let row = 0; row < numRows; row++) {
        interleavedBits[row * numCols + col] = bits[col * numRows + row];
      }
    }

    const result = new Uint8Array(Math.ceil(capacity / 8));
    for (let i = 0; i < interleavedBits.length; i++) {
      result[Math.floor(i / 8)] |= (interleavedBits[i] << (7 - (i % 8)));
    }

    return result;
  }

  /**
   * Deinterleaves bits. (Inverse of interleave)
   */
  static deinterleave(data: Uint8Array, numRows: number, numCols: number): Uint8Array {
    const totalBits = data.length * 8;
    const capacity = numRows * numCols;
    
    const bits = new Uint8Array(capacity);
    for (let i = 0; i < data.length; i++) {
      for (let j = 0; j < 8; j++) {
        bits[i * 8 + (7 - j)] = (data[i] >> j) & 1;
      }
    }

    const deinterleavedBits = new Uint8Array(capacity);
    for (let row = 0; row < numRows; row++) {
      for (let col = 0; col < numCols; col++) {
        deinterleavedBits[col * numRows + row] = bits[row * numCols + col];
      }
    }

    const result = new Uint8Array(Math.ceil(capacity / 8));
    for (let i = 0; i < deinterleavedBits.length; i++) {
        const byteIdx = Math.floor(i / 8);
        if (byteIdx < result.length) {
          result[byteIdx] |= (deinterleavedBits[i] << (7 - (i % 8)));
        }
    }

    return result;
  }
}
