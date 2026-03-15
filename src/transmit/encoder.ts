import { ResolvedConfig, SonicCodecConfig, EncodeResult } from '../core/types';
import { resolveConfig } from '../core/config';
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
   * Compiles bits into audio samples.
   */
  public encode(data: Uint8Array, sampleRate: number): EncodeResult {
    const { ofdm, fec } = this.config;
    
    // 1. Packetization & FEC
    const dataWithCrc = appendCrc32(data);
    const numBlocks = Math.ceil(dataWithCrc.length / fec.dataBytes);
    const encodedData = new Uint8Array(numBlocks * fec.rsN);

    for (let i = 0; i < numBlocks; i++) {
        const block = new Int32Array(fec.rsN);
        const start = i * fec.dataBytes;
        const end = Math.min(start + fec.dataBytes, dataWithCrc.length);
        const blockData = dataWithCrc.slice(start, end);
        
        const paddedBlock = new Int32Array(fec.rsK);
        paddedBlock.set(new Int32Array(Array.from(blockData)));
        
        const rsBlock = new Int32Array(fec.rsN);
        rsBlock.set(paddedBlock, 0);
        this.rsEncoder.encode(rsBlock, fec.eccBytes);
        
        encodedData.set(new Uint8Array(Array.from(rsBlock)), i * fec.rsN);
    }

    // 2. Interleaving & Scrambling
    const scrambled = new Scrambler().process(encodedData);
    console.log(`[Encoder] Scrambled first 10 bytes: `, scrambled.slice(0, 10));
    // For simplicity, we interleave across all blocks if they fit in a reasonable matrix
    // Or symbol-by-symbol. Let's do it symbol-by-symbol for now as per design "across time and frequency"
    // Actually, design says "spread continuous bits". Let's use a 2D matrix for the whole data.
    const numBits = scrambled.length * 8;
    const numSymbols = Math.ceil(numBits / ofdm.bitsPerSymbol);
    const interleaved = Interleaver.interleave(scrambled, numSymbols, ofdm.bitsPerSymbol);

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
      const bitBytes = interleaved.slice(Math.floor(startBit / 8), Math.ceil((startBit + ofdm.bitsPerSymbol) / 8));
      // Modulator expects Uint8Array of bits or bytes. Let's adjust modulator.
      const { real, imag } = this.modulateSymbol(modulator, bitBytes, s, sampleRate);
      dataSamplesList.push(ofdmGen.generateSymbol(real, imag, sampleRate));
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

  private modulateSymbol(modulator: Modulator, bits: Uint8Array, symbolIdx: number, sampleRate: number): { real: Float32Array; imag: Float32Array } {
    const { ofdm } = this.config;
    const real = new Float32Array(ofdm.fftSize);
    const imag = new Float32Array(ofdm.fftSize);

    // Pilot
    for (const idx of ofdm.pilotIndices) {
      const bin = Math.round((ofdm.freqLow + idx * ofdm.subcarrierSpacing) / (sampleRate / ofdm.fftSize));
      modulator.setCarrierByBin(real, imag, bin, 1, 0);
    }

    // Data (M-FSK)
    // Extract bits for this symbol and map to groups
    const bitArr = this.toBitArray(bits);
    const { fskGroupSize, numDataGroups, grayTable } = ofdm;
    const bitsPerGroup = Math.log2(fskGroupSize);

    for (let g = 0; g < numDataGroups; g++) {
      const start = g * bitsPerGroup;
      const groupBits = bitArr.slice(start, start + bitsPerGroup);
      const val = this.fromGrayBits(groupBits, grayTable);
      const subIdx = ofdm.dataSubcarrierIndices[g * fskGroupSize + val];
      const bin = Math.round((ofdm.freqLow + subIdx * ofdm.subcarrierSpacing) / (sampleRate / ofdm.fftSize));
      const phase = Math.random() * 2 * Math.PI;
      modulator.setCarrierByBin(real, imag, bin, 1, phase);
    }

    return { real, imag };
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
    // ... ignoring gear/fec for MVP header, assuming rx knows them

    // Use a very robust modulation for header (e.g., FSK16 regardless of config)
    // For simplicity, use the symbol-by-symbol modulation
    const { real, imag } = this.modulateSymbol(modulator, headerData, 0, sampleRate);
    const symbol = ofdmGen.generateSymbol(real, imag, sampleRate);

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
