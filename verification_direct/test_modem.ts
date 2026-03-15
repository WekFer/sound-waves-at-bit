import { OFDMGenerator } from '../src/transmit/ofdm-gen';
import { Demodulator } from '../src/receive/demodulator';
import { Encoder } from '../src/transmit/encoder';

function testModem() {
  const sampleRate = 48000;
  const tx = new Encoder({ gear: '3_balanced' }, sampleRate);
  const config = (tx as any).config;
  const { ofdm } = config;
  const bitsPerSymbol = ofdm.bitsPerSymbol;

  const ofdmGen = new OFDMGenerator(config);
  const demodulator = new Demodulator(config);

  // 1. Create bits
  const bits = new Uint8Array(bitsPerSymbol);
  for(let i=0; i<bitsPerSymbol; i++) bits[i] = (i % 7 > 3) ? 1 : 0;

  // 2. Modulate using the specific method in Encoder
  const { freqs, magnitudes, phases } = (tx as any).modulateSymbolFromBits(config, bits, 0, sampleRate);

  // 3. Generate Time Domain
  const symSamplesWithCp = ofdmGen.generateFromFreqs(freqs, magnitudes, phases, sampleRate);
  
  // 4. Demodulate
  const cpSamples = Math.floor(ofdm.guardInterval * sampleRate);
  const symbolSamples = Math.floor(ofdm.symbolDuration * sampleRate);
  const coreSamples = symSamplesWithCp.subarray(cpSamples, cpSamples + symbolSamples);
  
  const { bits: rxBits } = demodulator.demodulate(coreSamples, sampleRate);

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
