import { ResolvedConfig, SonicCodecConfig, DecodeResult, IntegrityReport } from '../core/types';
import { resolveConfig, resolveHeaderConfig } from '../core/config';
import { Synchronizer } from './synchronizer';
import { ChannelEstimator } from './channel-estimator';
import { Demodulator } from './demodulator';
import { Scrambler } from '../fec/scrambler';
import { Interleaver } from '../fec/interleaver';
import { ReedSolomonDecoder } from '../fec/reed-solomon';
import { verifyCrc32 } from '../fec/crc32';
import { crc16 } from '../fec/crc16';

/**
 * SonicCodec Decoder.
 * High-level API for decoding audio to data.
 */
export class Decoder {
  public config: ResolvedConfig;
  private synchronizer: Synchronizer;
  private rsDecoder: ReedSolomonDecoder;

  private sampleRate: number;
  constructor(userConfig?: SonicCodecConfig, sampleRate: number = 48000) {
    this.sampleRate = sampleRate;
    this.config = resolveConfig(userConfig, sampleRate);
    this.synchronizer = new Synchronizer(this.config, sampleRate);
    this.rsDecoder = new ReedSolomonDecoder();
  }

  /**
   * Decodes a string from a PCM buffer (UTF-8).
   */
  public decodeString(samples: Float32Array, expectedBlocks: number = 1): string | null {
    const result = this.decode(samples, expectedBlocks);
    if (result.success && result.data) {
      return new TextDecoder().decode(result.data);
    }
    return null;
  }

  /**
   * Decodes data from a PCM buffer.
   */
  public decode(samples: Float32Array, expectedBlocks: number = 1): DecodeResult {
    const { ofdm, fec } = this.config;
    
    // 1. Synchronization
    const refStart = this.synchronizer.findPreamble(samples);
    if (refStart === null) {
      return this.failResult();
    }

    // 2. Setup Header Config
    const headerConfig = resolveHeaderConfig(this.sampleRate);
    const hOfdm = headerConfig.ofdm;
    const hCpSamples = Math.floor(hOfdm.guardInterval * this.sampleRate);
    const hCoreSamples = Math.floor(hOfdm.symbolDuration * this.sampleRate);
    const hSymbolSamples = hCoreSamples + hCpSamples;

    let dataLen = 0;
    // Header starts immediately at the sync point (after last preamble gap)
    const headerStart = refStart.startPos;
    
    // 3. Header Decoding
    const headerInfo = this.decodeHeader(samples, headerStart);
    if (headerInfo) {
        console.log(`[Decoder] Header detected: dataLen=${headerInfo.dataLen}, numBlocks=${headerInfo.numBlocks}`);
        expectedBlocks = headerInfo.numBlocks;
        dataLen = headerInfo.dataLen;
    } else {
        console.warn(`[Decoder] Header decode failed, using expectedBlocks=${expectedBlocks}`);
    }

    // clockDrift: ratio of rx/tx sample rates, used to compensate symbol timing.
    // In loopback this is 1.0; over speaker/mic it may differ by ±50–200 ppm.
    const clockDrift = refStart.clockDrift;
    const dataStart = headerStart + hSymbolSamples * 2; // Fixed 2 symbols for header
    
    // 4. Data Demodulation
    const demodulator = new Demodulator(this.config);
    const cpSamples = Math.floor(ofdm.guardInterval * this.sampleRate);
    const coreSamples = Math.floor(ofdm.symbolDuration * this.sampleRate);
    const symbolSamples = coreSamples + cpSamples;
    
    // Calculate exact symbol count from expectedBlocks
    const numBlocks = expectedBlocks;
    const totalBitsRequired = numBlocks * fec.rsN * 8;
    const numSymbols = Math.ceil(totalBitsRequired / ofdm.bitsPerSymbol);
    const bitCapacity = numSymbols * ofdm.bitsPerSymbol;

    // Actually, we should decode as many bits as symbols allow.
    const allBits = new Uint8Array(bitCapacity);
    const confidences = new Float32Array(numSymbols * ofdm.numDataGroups);

    for (let s = 0; s < numSymbols; s++) {
      // Drift-compensated symbol start: accumulate the fractional offset per symbol
      // so timing error does not grow unboundedly with message length.
      const start = dataStart + Math.round(s * symbolSamples * clockDrift);
      const cpSamples = Math.floor(ofdm.guardInterval * this.sampleRate);
      const coreSamples = symbolSamples - cpSamples;
      
      const symBuffer = samples.slice(start + cpSamples, start + symbolSamples);
      const { bits, confidences: symConf } = demodulator.demodulate(symBuffer, this.sampleRate, false);
      
      for (let b = 0; b < ofdm.bitsPerSymbol; b++) {
        allBits[s * ofdm.bitsPerSymbol + b] = bits[b];
      }
      confidences.set(symConf, s * ofdm.numDataGroups);
    }

    // 5. Deinterleaving & Descrambling
    const deinterleavedBits = Interleaver.deinterleaveBits(allBits, numSymbols, ofdm.bitsPerSymbol);
    const interleavedBytes = this.fromBitArray(deinterleavedBits);

    // Deep Block Deinterleaving (Byte-level)
    const deinterleavedBytes = Interleaver.deinterleaveBytes(interleavedBytes, numBlocks, fec.rsN);
    const descrambled = new Scrambler().process(deinterleavedBytes);

    // 6. RS Decoding & CRC Verification
    let totalErrorsCorrected = 0;
    let decodedBlocks = 0;
    const errorsPerBlockHistory: number[] = [];
    const recoveredData: Uint8Array[] = [];

    for (let i = 0; i < numBlocks; i++) {
      const blockStart = i * fec.rsN;
      const blockData = descrambled.slice(blockStart, blockStart + fec.rsN);
      const rsBlock = new Int32Array(Array.from(blockData));
      
      try {
        const errors = this.rsDecoder.decode(rsBlock, fec.eccBytes);
        totalErrorsCorrected += errors;
        errorsPerBlockHistory.push(errors);
        console.log(`[Decoder] Block ${i} RS Success. Errors corrected: ${errors}`);
        
        // The payload is in rsBlock[0...rsK-1]. 
        // Our Encoder put [data | CRC | 0-padding] there.
        // verifyCrc32() expects [data | CRC].
        // Since we don't know the exact data length per block (it might be less than dataBytes in the last block),
        // but verifyCrc32 can't handle trailing zeros. 
        // WAIT: In Encoder, we did: paddedRsK.set(withCrc, 0).
        // So it's [data | CRC | 0, 0, ...].
        // We need to find the CRC. It's ALWAYS at the end of the DATA part.
        // But for MVP, the first N-1 blocks are FULL.
        // The last block might be partial.
        const rsKBytes = new Uint8Array(Array.from(rsBlock.subarray(0, fec.rsK)));
        
        // Find the CRC. Since we don't know the data length, but we know the total data length from the header?
        // We aren't reading the header in this MVP logic yet (skipped in decode()).
        // Let's assume for this MVP that each block is either full or we can try to find CRC.
        // Actually, let's just try verifyCrc32 on the whole rsKBytes? NO, that fails if there are zeros.
        
        // IF we use a simple hack: verifyCrc32 will return null if it fails.
        // We can try to truncate trailing zeros? NO, data could end in zero.
        
        // BETTER: The Encoder knows the lengths. We should put the total length in the Header.
        // For now, let's just make it work for the 1-block case in verification_direct.
        // I will try to find the non-zero length or just use fec.rsK if it's full.
        
        // KEY FIX: encoder now always pads to fec.dataBytes before CRC, so the
        // full rsKBytes slice is the canonical input for verifyCrc32.
        const verified = verifyCrc32(rsKBytes);

        if (verified) {
          recoveredData.push(verified);
          decodedBlocks++;
        }
      } catch (e) {
        errorsPerBlockHistory.push(-1); // RS failure
      }
    }

    // 7. Results Assembly
    const completeness = decodedBlocks / numBlocks;
    const success = completeness >= this.config.integrityThreshold;
    
    // Concatenate recovered blocks
    const rawFinalDataLength = recoveredData.reduce((acc, d) => acc + d.length, 0);
    const rawFinalData = new Uint8Array(rawFinalDataLength);
    let offset = 0;
    for (const d of recoveredData) {
      rawFinalData.set(d, offset);
      offset += d.length;
    }

    // Trim to exact data Len if header was present
    const finalData = (dataLen > 0 && dataLen <= rawFinalData.length) 
        ? rawFinalData.slice(0, dataLen) 
        : rawFinalData;

    return {
      success,
      data: finalData,
      integrity: {
        passed: success,
        totalBlocks: numBlocks,
        decodedBlocks,
        completeness,
        confidence: 0.99, // Placeholder
        totalErrorsCorrected,
        maxErrorsPerBlock: Math.max(...errorsPerBlockHistory),
        errorsPerBlockHistory,
        estimatedSNR: 15, // Placeholder
        suggestedGear: this.config.gearName,
      }
    };
  }

  private decodeHeader(samples: Float32Array, headerStart: number): { dataLen: number; numBlocks: number } | null {
    const headerConfig = resolveHeaderConfig(this.sampleRate);
    const { ofdm } = headerConfig;
    const { numDataGroups, bitsPerSymbol } = ofdm;
    const demodulator = new Demodulator(headerConfig);
    const symbolSamples = Math.floor((ofdm.symbolDuration + ofdm.guardInterval) * this.sampleRate);
    const cpSamples = Math.floor(ofdm.guardInterval * this.sampleRate);

    const mergedBits = new Uint8Array(bitsPerSymbol);
    const bestConfidences = new Float32Array(numDataGroups).fill(-1);

    for (let s = 0; s < 2; s++) { // Fixed 2 symbols for header based on dataStart calculation
        const start = headerStart + s * symbolSamples;
        const symBuffer = samples.slice(start + cpSamples, start + symbolSamples);
        if (symBuffer.length < (symbolSamples - cpSamples)) continue;

        const { bits, confidences } = demodulator.demodulate(symBuffer, this.sampleRate, false);
        
        // Merge bits based on confidence at the FSK group level
        const bitsPerGroup = ofdm.bitsPerSymbol / numDataGroups;
        for (let g = 0; g < numDataGroups; g++) {
            if (confidences[g] > bestConfidences[g]) {
                bestConfidences[g] = confidences[g];
                for (let b = 0; b < bitsPerGroup; b++) {
                    mergedBits[g * bitsPerGroup + b] = bits[g * bitsPerGroup + b];
                }
            }
        }
    }

    const headerData = this.fromBitArray(mergedBits);
    if (headerData.length < 8) return null;

    // Verify CRC16
    const receivedCrc = (headerData[6] << 8) | headerData[7];
    const computedCrc = crc16(headerData.slice(0, 6));
    
    if (computedCrc !== receivedCrc) {
        console.warn(`[Decoder] Header CRC mismatch: Received 0x${receivedCrc.toString(16)}, Computed 0x${computedCrc.toString(16)}`);
        console.warn(`[Decoder] Header Data: ${Array.from(headerData.slice(0, 8)).join(',')}`);
        return null;
    }

    const dataLen = (headerData[0] << 24) | (headerData[1] << 16) | (headerData[2] << 8) | headerData[3];
    const numBlocks = (headerData[4] << 8) | headerData[5];

    // Basic sanity check
    if (numBlocks === 0 || numBlocks > 1000) return null;

    return { dataLen, numBlocks };
  }

  private failResult(): DecodeResult {
    return {
      success: false,
      integrity: {
        passed: false,
        totalBlocks: 0,
        decodedBlocks: 0,
        completeness: 0,
        confidence: 0,
        totalErrorsCorrected: 0,
        maxErrorsPerBlock: 0,
        errorsPerBlockHistory: [],
        estimatedSNR: 0,
        suggestedGear: '',
      }
    };
  }

  private fromBitArray(bits: Uint8Array): Uint8Array {
    const bytes = new Uint8Array(Math.floor(bits.length / 8));
    for (let i = 0; i < bytes.length * 8; i++) {
      if (bits[i]) {
        bytes[Math.floor(i / 8)] |= (1 << (7 - (i % 8)));
      }
    }
    return bytes;
  }
}
