import { FFTWrapper } from '../src/dsp/fft';

function testFFT() {
  const size = 4096;
  const fft = new FFTWrapper(size);
  
  const input = new Float32Array(2400);
  for (let i = 0; i < 2400; i++) {
    input[i] = Math.cos(2 * Math.PI * 1000 * i / 48000);
  }
  
  const { real, imag } = fft.forward(input);
  const mag = fft.magnitude(real, imag);
  
  let max = 0;
  for (let i = 0; i < mag.length; i++) {
    if (mag[i] > max) max = mag[i];
  }
  console.log(`Max magnitude: ${max}`);
  console.log(`First 5 magnitudes:`, mag.slice(0, 5));
}

testFFT();
