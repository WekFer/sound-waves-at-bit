import { SonicTransmitter, SonicReceiver } from '../src/index';

/**
 * Direct Verification Module
 * Encodes a string to audio samples and immediately decodes them
 * to verify the signal processing and FEC pipeline.
 */

function verifyDirect(inputString: string) {
  console.log(`\n--- Starting Direct Verification ---`);
  console.log(`Input String: "${inputString}"`);

  // 1. Convert string to Uint8Array
  const textEncoder = new TextEncoder();
  const inputData = textEncoder.encode(inputString);
  const sampleRate = 48000;

  // 2. Encode
  console.log(`\n[Encoder] Initializing...`);
  const tx = new SonicTransmitter({ gear: '3_balanced' });
  const encodeResult = tx.encode(inputData, sampleRate);
  
  // Calculate blocks (workaround for skipped header in MVP)
  const fccParams = tx['config'].fec;
  const numBlocks = Math.ceil(inputData.length / fccParams.dataBytes);

  console.log(`[Encoder] Generated ${encodeResult.samples.length} samples.`);
  console.log(`[Encoder] Total duration: ${encodeResult.duration.toFixed(3)}s`);
  console.log(`[Encoder] Total data symbols: ${encodeResult.totalSymbols}`);
  console.log(`[Encoder] Expected blocks: ${numBlocks}`);
  console.log(`[Encoder] Effective data rate: ${encodeResult.effectiveRate.toFixed(1)} bps`);

  // 3. Decode
  console.log(`\n[Decoder] Initializing...`);
  const rx = new SonicReceiver({ gear: '3_balanced' }, sampleRate);
  
  console.log(`[Decoder] Decoding samples...`);
  const decodeResult = rx.decode(encodeResult.samples, numBlocks);

  // 4. Verification Check
  if (decodeResult.success && decodeResult.data) {
    const textDecoder = new TextDecoder();
    const outputString = textDecoder.decode(decodeResult.data);
    console.log(`\n[Result] Decode SUCCESS!`);
    console.log(`Output String: "${outputString}"`);
    console.log(`Integrity Report:`, decodeResult.integrity);

    if (inputString === outputString) {
      console.log(`\n✅ TEST PASSED: Input perfectly matches output.`);
    } else {
      console.log(`\n❌ TEST FAILED: Output string differs from input.`);
    }
  } else {
    console.log(`\n❌ TEST FAILED: Decoder returned success = false.`);
    console.log(`Integrity Report:`, decodeResult.integrity);
  }
}

// Run test with various inputs
verifyDirect("Hello, Sound Waves at Bit!");
verifyDirect("This is a longer test string to ensure that the Reed-Solomon encoding handles multiple blocks correctly and can recover the exact sequence without issues.");
