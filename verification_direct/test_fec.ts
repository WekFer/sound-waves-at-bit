import { ReedSolomonEncoder, ReedSolomonDecoder } from '../src/fec/reed-solomon';
import { Scrambler } from '../src/fec/scrambler';
import { Interleaver } from '../src/fec/interleaver';

const N = 255;
const ECC = 32;
const K = N - ECC;

function testFEC() {
  const rsEnc = new ReedSolomonEncoder();
  const rsDec = new ReedSolomonDecoder();

  // 1. Create Data
  const data = new Uint8Array(K);
  for (let i = 0; i < K; i++) data[i] = i % 256;

  // 2. RS Encode
  const block = new Int32Array(N);
  block.set(Array.from(data), 0);
  rsEnc.encode(block, ECC);
  const encoded = new Uint8Array(Array.from(block));

  // 3. Scramble
  const scrambled = new Scrambler().process(encoded);

  // 4. Interleave
  const bitsPerSymbol = 72; // e.g. 3_balanced
  const numSymbols = Math.ceil((N * 8) / bitsPerSymbol);
  const interleaved = Interleaver.interleave(scrambled, numSymbols, bitsPerSymbol);

  // 5. Deinterleave
  const deinterleaved = Interleaver.deinterleave(interleaved, numSymbols, bitsPerSymbol);

  // 6. Descramble
  const descrambled = new Scrambler().process(deinterleaved);

  // 7. Extract block and decode
  const rxBlock = new Int32Array(Array.from(descrambled.slice(0, N)));
  try {
    const errors = rsDec.decode(rxBlock, ECC);
    console.log("RS Decode Success! Errors fixed:", errors);
    
    // Check if data matches
    let match = true;
    for (let i = 0; i < K; i++) {
        if (rxBlock[i] !== data[i]) match = false;
    }
    console.log("Data Match:", match);
  } catch (e) {
    console.error("RS Decode Failed:", e);
  }
}

testFEC();
