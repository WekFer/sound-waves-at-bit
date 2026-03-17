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
  /**
   * Interleaves a bit array.
   */
  static interleaveBits(bits: Uint8Array, numRows: number, numCols: number): Uint8Array {
    const capacity = numRows * numCols;
    const paddedBits = new Uint8Array(capacity);
    paddedBits.set(bits.subarray(0, capacity));

    const interleaved = new Uint8Array(capacity);
    for (let col = 0; col < numCols; col++) {
      for (let row = 0; row < numRows; row++) {
        interleaved[row * numCols + col] = paddedBits[col * numRows + row];
      }
    }
    return interleaved;
  }

  /**
   * Deinterleaves a bit array.
   */
  static deinterleaveBits(bits: Uint8Array, numRows: number, numCols: number): Uint8Array {
    const capacity = numRows * numCols;
    const deinterleaved = new Uint8Array(capacity);
    for (let row = 0; row < numRows; row++) {
      for (let col = 0; col < numCols; col++) {
        deinterleaved[col * numRows + row] = bits[row * numCols + col];
      }
    }
    return deinterleaved;
  }

  static interleave(data: Uint8Array, numRows: number, numCols: number): Uint8Array {
    const totalBits = data.length * 8;
    const bits = new Uint8Array(totalBits);
    for (let i = 0; i < data.length; i++) {
      for (let j = 0; j < 8; j++) {
        bits[i * 8 + (7 - j)] = (data[i] >> j) & 1;
      }
    }
    const interleavedBits = this.interleaveBits(bits, numRows, numCols);
    const result = new Uint8Array(Math.ceil(interleavedBits.length / 8));
    for (let i = 0; i < interleavedBits.length; i++) {
        result[Math.floor(i / 8)] |= (interleavedBits[i] << (7 - (i % 8)));
    }
    return result;
  }

  static deinterleave(data: Uint8Array, numRows: number, numCols: number): Uint8Array {
    const totalBits = data.length * 8;
    const bits = new Uint8Array(totalBits);
    for (let i = 0; i < data.length; i++) {
      for (let j = 0; j < 8; j++) {
        bits[i * 8 + (7 - j)] = (data[i] >> j) & 1;
      }
    }
    const deinterleavedBits = this.deinterleaveBits(bits, numRows, numCols);
    const result = new Uint8Array(Math.ceil(deinterleavedBits.length / 8));
    for (let i = 0; i < deinterleavedBits.length; i++) {
        result[Math.floor(i / 8)] |= (deinterleavedBits[i] << (7 - (i % 8)));
    }
    return result;
  }

  static interleaveBytes(data: Uint8Array, numRows: number, numCols: number): Uint8Array {
    const capacity = numRows * numCols;
    const result = new Uint8Array(capacity);
    for (let r = 0; r < numRows; r++) {
      for (let c = 0; c < numCols; c++) {
        result[c * numRows + r] = data[r * numCols + c];
      }
    }
    return result;
  }

  static deinterleaveBytes(data: Uint8Array, numRows: number, numCols: number): Uint8Array {
    const capacity = numRows * numCols;
    const result = new Uint8Array(capacity);
    for (let c = 0; c < numCols; c++) {
      for (let r = 0; r < numRows; r++) {
        result[r * numCols + c] = data[c * numRows + r];
      }
    }
    return result;
  }
}
