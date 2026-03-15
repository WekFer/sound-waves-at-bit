import { ResolvedConfig, SonicCodecConfig, DecodeResult, IntegrityReport } from '../core/types';
import { resolveConfig } from '../core/config';
import { Synchronizer } from './synchronizer';
import { ChannelEstimator } from './channel-estimator';
import { Demodulator } from './demodulator';
import { Scrambler } from '../fec/scrambler';
import { Interleaver } from '../fec/interleaver';
import { ReedSolomonDecoder } from '../fec/reed-solomon';
import { verifyCrc32 } from '../fec/crc32';

/**
 * SonicCodec Decoder.
 * High-level API for decoding audio to data.
 */
export class Decoder {
  private config: ResolvedConfig;
  private synchronizer: Synchronizer;
  private rsDecoder: ReedSolomonDecoder;

  constructor(userConfig?: SonicCodecConfig, private sampleRate: number = 44100) {
    this.config = resolveConfig(userConfig);
    this.synchronizer = new Synchronizer(this.config, sampleRate);
    this.rsDecoder = new ReedSolomonDecoder();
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

    // 2. Channel Estimation
    const estimator = new ChannelEstimator(this.config);
    const refSamples = samples.slice(refStart, refStart + Math.floor(ofdm.symbolDuration * this.sampleRate));
    estimator.estimateFromReference(refSamples, this.sampleRate);

    // 3. Header Decoding
    const headerStart = refStart + Math.floor(ofdm.symbolDuration * this.sampleRate);
    const symbolSamples = Math.floor((ofdm.symbolDuration + ofdm.guardInterval) * this.sampleRate);
    
    // For now, we just skip the header symbols or extract length if possible
    const headerEnd = headerStart + symbolSamples * 2; // Assuming 2 symbols
    const dataStart = headerEnd;
    
    // 4. Data Demodulation
    const demodulator = new Demodulator(this.config);
    // Reuse symbolSamples from above
    
    // Calculate exact symbol count from expectedBlocks
    const numBlocks = expectedBlocks;
    const totalBitsRequired = numBlocks * fec.rsN * 8;
    const numSymbols = Math.ceil(totalBitsRequired / ofdm.bitsPerSymbol);
    const bitCapacity = numSymbols * ofdm.bitsPerSymbol;

    // Actually, we should decode as many bits as symbols allow.
    const allBits = new Uint8Array(bitCapacity);
    const confidences = new Float32Array(numSymbols * ofdm.numDataGroups);

    for (let s = 0; s < numSymbols; s++) {
      const start = dataStart + s * symbolSamples;
      const cpSamples = Math.floor(ofdm.guardInterval * this.sampleRate);
      const coreSamples = symbolSamples - cpSamples;
      
      const symBuffer = samples.slice(start + cpSamples, start + symbolSamples); // Discard CP
      const { bits, confidences: symConf } = demodulator.demodulate(symBuffer, this.sampleRate);
      
      for (let b = 0; b < ofdm.bitsPerSymbol; b++) {
        allBits[s * ofdm.bitsPerSymbol + b] = bits[b];
      }
      confidences.set(symConf, s * ofdm.numDataGroups);
    }

    // 5. Deinterleaving & Descrambling
    const bitBytes = this.fromBitArray(allBits);
    const deinterleaved = Interleaver.deinterleave(bitBytes, numSymbols, ofdm.bitsPerSymbol);
    const descrambled = new Scrambler().process(deinterleaved);

    // 6. RS Decoding & CRC Verification
    let totalErrorsCorrected = 0;
    let decodedBlocks = 0;
    const errorsPerBlockHistory: number[] = [];
    const recoveredData: Uint8Array[] = [];

    // DEBUG HACK JUST FOR DIAGNOSING
    console.log(`[Decoder] Descrambled first 10 bytes: `, descrambled.slice(0, 10));

    for (let i = 0; i < numBlocks; i++) {
      const blockStart = i * fec.rsN;
      const blockData = descrambled.slice(blockStart, blockStart + fec.rsN);
      const rsBlock = new Int32Array(Array.from(blockData));
      
      try {
        const errors = this.rsDecoder.decode(rsBlock, fec.eccBytes);
        totalErrorsCorrected += errors;
        errorsPerBlockHistory.push(errors);
        
        const payload = new Uint8Array(Array.from(rsBlock.subarray(0, fec.rsK)));
        const verified = verifyCrc32(payload);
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
    const finalDataLength = recoveredData.reduce((acc, d) => acc + d.length, 0);
    const finalData = new Uint8Array(finalDataLength);
    let offset = 0;
    for (const d of recoveredData) {
      finalData.set(d, offset);
      offset += d.length;
    }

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
    const bytes = new Uint8Array(Math.ceil(bits.length / 8));
    for (let i = 0; i < bits.length; i++) {
      bytes[Math.floor(i / 8)] |= (bits[i] << (7 - (i % 8)));
    }
    return bytes;
  }
}
