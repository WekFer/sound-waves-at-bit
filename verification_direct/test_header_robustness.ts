import { Encoder } from '../src/transmit/encoder';
import { Decoder } from '../src/receive/decoder';
import process from 'process';

async function testHeaderRobustness() {
  const sampleRate = 48000;
  
  // 1. Sender uses Gear '1_ultra_robust'
  const encoder = new Encoder({ gear: '1_ultra_robust' }, sampleRate);
  const testData = new TextEncoder().encode("Hello Robust Header!");
  const { samples } = encoder.encode(testData, sampleRate);

  console.log(`[Test] Samples generated with Gear '1_ultra_robust', length: ${samples.length}`);

  // 2. Receiver uses Gear '5_turbo' (very different parameters)
  // Even if the gears are different, the header should be decodable.
  const decoder = new Decoder({ gear: '5_turbo' }, sampleRate);
  
  // Hook into console.log to intercept header detection log
  let detectedHeaderInfo: any = null;
  const originalLog = console.log;
  console.log = (...args: any[]) => {
    if (typeof args[0] === 'string' && args[0].includes('[Decoder] Header detected')) {
      const match = args[0].match(/dataLen=(\d+), numBlocks=(\d+)/);
      if (match) {
        detectedHeaderInfo = {
          dataLen: parseInt(match[1]),
          numBlocks: parseInt(match[2])
        };
      }
    }
    originalLog(...args);
  };

  const result = decoder.decode(samples);
  
  console.log = originalLog; // Restore

  console.log("--- Test Results ---");
  if (detectedHeaderInfo) {
    console.log(`SUCCESS: Header detected! dataLen=${detectedHeaderInfo.dataLen}, numBlocks=${detectedHeaderInfo.numBlocks}`);
    const expectedBlocks = Math.ceil(testData.length / encoder['config'].fec.dataBytes);
    
    if (detectedHeaderInfo.dataLen === testData.length && detectedHeaderInfo.numBlocks === expectedBlocks) {
      console.log("SUCCESS: Header values are correct.");
    } else {
      console.error(`FAILURE: Header values mismatch. Expected dataLen=${testData.length}, numBlocks=${expectedBlocks}`);
      process.exit(1);
    }
  } else {
    console.error("FAILURE: Header NOT detected or decoding failed.");
    process.exit(1);
  }

  // Note: Payload decoding might still fail if gears are different, which is expected for now
  // unless we implement gear-switching in Decoder.
  console.log(`Payload decoding success: ${result.success}`);
}

testHeaderRobustness().catch(err => {
  console.error(err);
  process.exit(1);
});
