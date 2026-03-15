import { ResolvedConfig, SonicCodecConfig, EncodeResult } from '../core/types';
import { resolveConfig, resolveHeaderConfig } from '../core/config';
import { crc32, appendCrc32 } from '../fec/crc32';
import { Scrambler } from '../fec/scrambler';
import { Interleaver } from '../fec/interleaver';
import { ReedSolomonEncoder } from '../fec/reed-solomon';
import { Modulator } from './modulator';
import { OFDMGenerator } from './ofdm-gen';
import { generatePreamble, generatePostamble } from './preamble-gen';
import { HEADER_SYMBOLS } from '../core/constants';

/**
 * SonicCodec Encoder.
 * High-level API for encoding data to audio.
 */
export class Encoder {
  private config: ResolvedConfig;
  private rsEncoder: ReedSolomonEncoder;

  constructor(userConfig?: SonicCodecConfig) {
    this.config = resolveConfig(userConfig);
    this.rsEncoder = new ReedSolomonEncoder();
  }

  /**
   * Compiles a string into audio samples (UTF-8).
   */
  public encodeString(text: string, sampleRate: number): EncodeResult {
    const data = new TextEncoder().encode(text);
    return this.encode(data, sampleRate);
  }

  /**
   * Compiles bits into audio samples.
   */
  public encode(data: Uint8Array, sampleRate: number): EncodeResult {
    const { ofdm, fec } = this.config;
    
    // 1. Packetization, CRC per block, and FEC
    const numBlocks = Math.ceil(data.length / fec.dataBytes);
    const encodedData = new Uint8Array(numBlocks * fec.rsN);

    for (let i = 0; i < numBlocks; i++) {
        const start = i * fec.dataBytes;
        const end = Math.min(start + fec.dataBytes, data.length);
        const blockPayload = data.slice(start, end);
        
        // Create block of size fec.rsK
        const rsKBlock = new Uint8Array(fec.rsK);
        rsKBlock.set(blockPayload, 0);
        
        // Append CRC to the end of the payload if it's a full block,
        // or to a fixed position? Let's use appendCrc32 logic on the payload segment
        // and pad the rest of rsK with zeros.
        const withCrc = appendCrc32(blockPayload);
        // We must ensure withCrc fits in rsK. 
        // fec.dataBytes is already rsK - 4.
        
        const paddedRsK = new Uint8Array(fec.rsK);
        paddedRsK.set(withCrc, 0); // CRC will be at withCrc.length - 4

        const rsBlock = new Int32Array(fec.rsN);
        rsBlock.set(Array.from(paddedRsK), 0);
        this.rsEncoder.encode(rsBlock, fec.eccBytes);
        
        encodedData.set(new Uint8Array(Array.from(rsBlock)), i * fec.rsN);
    }

    // 2. Interleaving & Scrambling
    const scrambled = new Scrambler().process(encodedData);
    
    // Convert WHOLE scrambled buffer to bits for Interleaver
    const scrambledBits = this.toBitArray(scrambled);
    const numBits = scrambledBits.length;
    const numSymbols = Math.ceil(numBits / ofdm.bitsPerSymbol);
    const interleavedBits = Interleaver.interleaveBits(scrambledBits, numSymbols, ofdm.bitsPerSymbol);

    // 3. Header Generation
    const headerSamples = this.generateHeader(data.length, numBlocks, sampleRate);

    // 4. Signal Generation
    const modulator = new Modulator(this.config);
    const ofdmGen = new OFDMGenerator(this.config);
    
    const preamble = generatePreamble(this.config, sampleRate);
    const postamble = generatePostamble(this.config, sampleRate);

    const dataSamplesList: Float32Array[] = [];
    for (let s = 0; s < numSymbols; s++) {
      const startBit = s * ofdm.bitsPerSymbol;
      const bits = interleavedBits.slice(startBit, startBit + ofdm.bitsPerSymbol);
      const { freqs, magnitudes, phases } = this.modulateSymbolFromBits(this.config, bits, s, sampleRate);
      dataSamplesList.push(ofdmGen.generateFromFreqs(freqs, magnitudes, phases, sampleRate));
    }

    // 5. Concatenation
    const totalSamplesCount = preamble.length + headerSamples.length + dataSamplesList.reduce((acc, s) => acc + s.length, 0) + postamble.length;
    const allSamples = new Float32Array(totalSamplesCount);
    
    let offset = 0;
    allSamples.set(preamble, offset); offset += preamble.length;
    allSamples.set(headerSamples, offset); offset += headerSamples.length;
    for (const ds of dataSamplesList) {
      allSamples.set(ds, offset);
      offset += ds.length;
    }
    allSamples.set(postamble, offset);

    return {
      samples: allSamples,
      duration: allSamples.length / sampleRate,
      effectiveRate: (data.length * 8) / (allSamples.length / sampleRate),
      totalSymbols: numSymbols,
    };
  }

  private modulateSymbolFromBits(config: ResolvedConfig, bits: Uint8Array, symbolIdx: number, sampleRate: number): { freqs: number[]; magnitudes: number[]; phases: number[] } {
    const { ofdm } = config;
    const freqs: number[] = [];
    const magnitudes: number[] = [];
    const phases: number[] = [];

    // Pilot
    for (const idx of ofdm.pilotIndices) {
      freqs.push(ofdm.freqLow + idx * ofdm.subcarrierSpacing);
      magnitudes.push(1.0);
      phases.push(0.0);
    }

    // Data (M-FSK)
    const { fskGroupSize, numDataGroups, grayTable } = ofdm;
    const bitsPerGroup = Math.log2(fskGroupSize);

    for (let g = 0; g < numDataGroups; g++) {
      const start = g * bitsPerGroup;
      const groupBits = bits.slice(start, start + bitsPerGroup);
      const val = this.fromGrayBits(groupBits, grayTable);
      const subIdx = ofdm.dataSubcarrierIndices[g * fskGroupSize + val];
      
      freqs.push(ofdm.freqLow + subIdx * ofdm.subcarrierSpacing);
      magnitudes.push(1.0);
      phases.push(Math.random() * 2 * Math.PI);
    }

    return { freqs, magnitudes, phases };
  }

  private generateHeader(dataLen: number, numBlocks: number, sampleRate: number): Float32Array {
    const { ofdm } = this.config;
    const ofdmGen = new OFDMGenerator(this.config);
    const modulator = new Modulator(this.config);

    // Header: [len (4) | blocks (2) | gearIdx (1) | fecIdx (1)] - 8 bytes
    const headerData = new Uint8Array(8);
    headerData[0] = (dataLen >>> 24) & 0xFF;
    headerData[1] = (dataLen >>> 16) & 0xFF;
    headerData[2] = (dataLen >>> 8) & 0xFF;
    headerData[3] = dataLen & 0xFF;
    headerData[4] = (numBlocks >>> 8) & 0xFF;
    headerData[5] = numBlocks & 0xFF;

    const headerBits = this.toBitArray(headerData);
    
    const headerConfig = resolveHeaderConfig();
    const headerOfdmGen = new OFDMGenerator(headerConfig);
    const { freqs, magnitudes, phases } = this.modulateSymbolFromBits(headerConfig, headerBits, 0, sampleRate);
    const symbol = headerOfdmGen.generateFromFreqs(freqs, magnitudes, phases, sampleRate);

    // Repeat the header symbol for robustness as per design
    const result = new Float32Array(symbol.length * HEADER_SYMBOLS);
    for (let i = 0; i < HEADER_SYMBOLS; i++) {
      result.set(symbol, i * symbol.length);
    }
    return result;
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
