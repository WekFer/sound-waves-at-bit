import { resolveConfig } from '../src/core/config';
import { Modulator } from '../src/transmit/modulator';
import { OFDMGenerator } from '../src/transmit/ofdm-gen';
import { Demodulator } from '../src/receive/demodulator';

function testModem() {
  const sampleRate = 48000;
  const config = resolveConfig({ gear: '3_balanced' });
  
  const modulator = new Modulator(config);
  const ofdmGen = new OFDMGenerator(config);
  const demodulator = new Demodulator(config);

  // 1. Create 1 symbol worth of bits
  const bitsText = "Hello";
  const { ofdm } = config;
  const bitsPerSymbol = ofdm.bitsPerSymbol; // 72 for 3_balanced
  const byteCount = bitsPerSymbol / 8; // 9
  const data = new Uint8Array(byteCount);
  for(let i=0; i<byteCount; i++) data[i] = i * 25 + 7;

  // Convert to bits
  const bits = new Uint8Array(bitsPerSymbol);
  for (let i = 0; i < byteCount; i++) {
    for (let j = 0; j < 8; j++) {
      bits[i * 8 + (7 - j)] = (data[i] >> j) & 1;
    }
  }

  // 2. Modulate
  const real = new Float32Array(ofdm.fftSize);
  const imag = new Float32Array(ofdm.fftSize);
  
  // FSK
  const bitsPerGroup = Math.log2(ofdm.fskGroupSize);
  for (let g = 0; g < ofdm.numDataGroups; g++) {
    const start = g * bitsPerGroup;
    const groupBits = bits.subarray(start, start + bitsPerGroup);
    
    // fromGrayBits
    let val = 0;
    for (let i = 0; i < ofdm.grayTable.length; i++) {
        let match = true;
        for (let j = 0; j < groupBits.length; j++) {
            if (ofdm.grayTable[i][j] !== groupBits[j]) match = false;
        }
        if (match) val = i;
    }
    
    const subIdx = ofdm.dataSubcarrierIndices[g * ofdm.fskGroupSize + val];
    const bin = Math.round((ofdm.freqLow + subIdx * ofdm.subcarrierSpacing) / (sampleRate / ofdm.fftSize));
    modulator.setCarrierByBin(real, imag, bin, 1, 0);
  }

  // 3. Generate Time Domain
  const symSamplesWithCp = ofdmGen.generateSymbol(real, imag, sampleRate);
  console.log(`ofdm.fftSize = ${ofdm.fftSize}`);
  console.log(`ofdm.symbolDuration = ${ofdm.symbolDuration}`);
  console.log(`Calculated symbolSamples (no CP) = ${Math.floor(ofdm.symbolDuration * sampleRate)}`);
  console.log(`Time domain buffer length with CP = ${symSamplesWithCp.length}`);
  
  // 4. Demodulate
  // Discard CP
  const cpSamples = Math.floor(ofdm.guardInterval * sampleRate);
  const symbolSamples = Math.floor(ofdm.symbolDuration * sampleRate);
  const symBuffer = symSamplesWithCp.subarray(cpSamples, cpSamples + symbolSamples);
  console.log(`Sliced core buffer for RX FFT = ${symBuffer.length}`);
  
  const { bits: rxBits } = demodulator.demodulate(symBuffer, sampleRate);

  // 5. Compare
  let errors = 0;
  for (let i = 0; i < bitsPerSymbol; i++) {
    if (bits[i] !== rxBits[i]) errors++;
  }
  
  console.log(`Modem Test: ${errors} errors out of ${bitsPerSymbol} bits.`);
  if (errors > 0) {
      console.log("TX Bits:", Array.from(bits).join(''));
      console.log("RX Bits:", Array.from(rxBits).join(''));
  }
}

testModem();
