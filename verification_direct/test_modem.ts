import { OFDMGenerator } from '../src/transmit/ofdm-gen';
import { Demodulator } from '../src/receive/demodulator';
import { Encoder } from '../src/transmit/encoder';
import { Modulator } from '../src/transmit/modulator';

function testModem() {
  const sampleRate = 48000;
  const tx = new Encoder({ gear: '3_balanced' });
  const config = (tx as any).config;
  const { ofdm } = config;
  const bitsPerSymbol = ofdm.bitsPerSymbol;

  const modulator = new Modulator(config);
  const ofdmGen = new OFDMGenerator(config);
  const demodulator = new Demodulator(config);

  // 1. Create bits
  const bits = new Uint8Array(bitsPerSymbol);
  for(let i=0; i<bitsPerSymbol; i++) bits[i] = (i % 7 > 3) ? 1 : 0;

  // 2. Modulate using the specific method in Encoder
  const { real, imag } = (tx as any).modulateSymbolFromBits(modulator, bits, 0, sampleRate);

  // 3. Generate Time Domain
  const symSamplesWithCp = ofdmGen.generateSymbol(real, imag, sampleRate);
  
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
