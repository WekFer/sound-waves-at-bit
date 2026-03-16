import { AudioRecorder } from './src/receive/recorder';
import { FFTWrapper } from './src/dsp/fft';
import { hannWindow } from './src/dsp/window';

const canvas = document.getElementById('spectrumCanvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const statusElement = document.getElementById('status') as HTMLDivElement;
const btnCapture = document.getElementById('btnCapture') as HTMLButtonElement;
const btnPlay = document.getElementById('btnPlay') as HTMLButtonElement;
const deviceSelect = document.getElementById('deviceSelect') as HTMLSelectElement;
const meterBar = document.getElementById('meterBar') as HTMLDivElement;
const logElement = document.getElementById('log') as HTMLDivElement;

const valAvgFloor = document.getElementById('valAvgFloor') as HTMLSpanElement;
const valPeakFreq = document.getElementById('valPeakFreq') as HTMLSpanElement;
const valPeakVal = document.getElementById('valPeakVal') as HTMLSpanElement;

let recordedChunks: Float32Array[] = [];
let lastRecordedSignal: Float32Array | null = null;
import { AudioPlayer } from './src/transmit/player';
const player = new AudioPlayer();

const recorder = new AudioRecorder((samples) => {
    recordedChunks.push(new Float32Array(samples));
    
    // Update real-time meter
    let sum = 0;
    for(let i=0; i<samples.length; i++) sum += samples[i]*samples[i];
    const rms = Math.sqrt(sum / samples.length);
    const db = 20 * Math.log10(Math.max(rms, 1e-4)); // -80dB floor for meter
    const percent = Math.max(0, (db + 80) / 80 * 100);
    meterBar.style.width = `${percent}%`;
    if (percent > 80) meterBar.style.background = '#f87171';
    else if (percent > 50) meterBar.style.background = '#facc15';
    else meterBar.style.background = '#4ade80';
});

async function initDevices() {
    try {
        // Request initial permission to get labels
        await navigator.mediaDevices.getUserMedia({ audio: true });
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter(d => d.kind === 'audioinput');
        
        audioInputs.forEach(d => {
            const opt = document.createElement('option');
            opt.value = d.deviceId;
            opt.textContent = d.label || `Microphone ${deviceSelect.length}`;
            deviceSelect.appendChild(opt);
        });
        log(`Found ${audioInputs.length} audio inputs.`);
    } catch (err) {
        log("Error listing devices: " + err);
    }
}
initDevices();

function log(msg: string) {
    const div = document.createElement('div');
    div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    logElement.appendChild(div);
    logElement.scrollTop = logElement.scrollHeight;
}

btnCapture.addEventListener('click', async () => {
    btnCapture.disabled = true;
    btnPlay.disabled = true;
    statusElement.textContent = "Capturing 1s of ambient noise...";
    log(`Starting capture (Device: ${deviceSelect.selectedOptions[0].text})...`);
    
    try {
        recordedChunks = [];
        await recorder.start(deviceSelect.value || undefined);
        log(`Recording started. Rate: ${recorder.getSampleRate()}Hz`);
        
        // Capture for 1.1s to be safe
        await new Promise(r => setTimeout(r, 1100));
        
        recorder.stop();
        log("Recording stopped.");
        
        if (recordedChunks.length === 0) {
            throw new Error("No data received from AudioWorklet!");
        }

        // Process
        const totalSamples = recordedChunks.reduce((acc, c) => acc + c.length, 0);
        const signal = new Float32Array(totalSamples);
        let offset = 0;
        let nonZeroCount = 0;
        for (const chunk of recordedChunks) {
            signal.set(chunk, offset);
            offset += chunk.length;
            for(let i=0; i<chunk.length; i++) if(chunk[i] !== 0) nonZeroCount++;
        }

        if (nonZeroCount === 0) {
            log("WARNING: Captured audio is COMPLETE SILENCE (all zeros). Check mic permissions/mute.");
        } else {
            log(`Captured ${totalSamples} samples (${nonZeroCount} non-zero).`);
        }

        lastRecordedSignal = signal;
        analyzeNoise(signal, recorder.getSampleRate() || 44100);
        btnPlay.disabled = false;
    } catch (err: any) {
        log(`CRITICAL ERROR: ${err.message}`);
        statusElement.textContent = `Error: ${err.message}`;
    } finally {
        btnCapture.disabled = false;
    }
});

btnPlay.addEventListener('click', async () => {
    if (!lastRecordedSignal) return;
    log("Playing back last capture...");
    const rate = recorder.getSampleRate() || 44100;
    await player.play(lastRecordedSignal, rate);
    log("Playback finished.");
});

function analyzeNoise(signal: Float32Array, sampleRate: number) {
    // We want a high-resolution FFT. 1s of audio is ~44100 samples.
    // Let's use 32768 as the FFT size.
    const fftSize = 32768;
    if (signal.length < fftSize) {
        log(`Warning: Recording too short (${signal.length} samples). Padding with zeros.`);
    }
    
    const fft = new FFTWrapper(fftSize);
    const input = new Float32Array(fftSize);
    const window = hannWindow(fftSize);
    
    // Copy signal to input and apply window
    for (let i = 0; i < fftSize; i++) {
        input[i] = (i < signal.length ? signal[i] : 0) * window[i];
    }
    
    const { real, imag } = fft.forward(input);
    const mag = fft.magnitude(real, imag);
    
    // Normalized magnitude in dB
    // mag[i] = sqrt(real^2 + imag^2). For a pure sine of amplitude 1.0, 
    // mag[bin] after FFT of size N is approx N/2.
    // We normalize by N/2 to get amplitude, then 20*log10.
    const dbSpectrum = new Float32Array(fftSize / 2);
    const frequencies = new Float32Array(fftSize / 2);
    
    let sumDb = 0;
    let countInRange = 0;
    let peakValue = -Infinity;
    let peakFreq = 0;

    for (let i = 0; i < fftSize / 2; i++) {
        const freq = (i * sampleRate) / fftSize;
        frequencies[i] = freq;
        
        // Amplitude normalized by N/2 (standard for real FFT scaling)
        let amplitude = (mag[i] * 2) / fftSize;
        let db = 20 * Math.log10(Math.max(amplitude, 1e-10));
        dbSpectrum[i] = db;
        
        if (freq >= 200 && freq <= 10000) {
            sumDb += db;
            countInRange++;
            if (db > peakValue) {
                peakValue = db;
                peakFreq = freq;
            }
        }
    }

    valAvgFloor.textContent = (sumDb / countInRange).toFixed(1);
    valPeakFreq.textContent = peakFreq.toFixed(0);
    valPeakVal.textContent = peakValue.toFixed(1);
    
    log(`Analysis: Peak ${peakValue.toFixed(1)}dB at ${peakFreq.toFixed(0)}Hz. Avg floor: ${(sumDb/countInRange).toFixed(1)}dB`);
    
    drawSpectrum(frequencies, dbSpectrum);
}

function drawSpectrum(freqs: Float32Array, dbs: Float32Array) {
    const width = canvas.width = canvas.offsetWidth;
    const height = canvas.height = canvas.offsetHeight;
    
    ctx.clearRect(0, 0, width, height);
    
    const minFreq = 200;
    const maxFreq = 10000;
    const minDb = -120;
    const maxDb = 0;

    ctx.strokeStyle = '#6366f1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    
    let first = true;
    for (let i = 0; i < freqs.length; i++) {
        const f = freqs[i];
        if (f < minFreq || f > maxFreq) continue;
        
        const x = ((f - minFreq) / (maxFreq - minFreq)) * width;
        const y = ((dbs[i] - maxDb) / (minDb - maxDb)) * height;
        
        if (first) {
            ctx.moveTo(x, y);
            first = false;
        } else {
            ctx.lineTo(x, y);
        }
    }
    ctx.stroke();
    
    // Draw grid
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.setLineDash([5, 5]);
    for (let f = 1000; f <= 10000; f += 1000) {
        const x = ((f - minFreq) / (maxFreq - minFreq)) * width;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
        ctx.fillStyle = '#475569';
        ctx.fillText(`${f/1000}k`, x + 2, height - 5);
    }
    
    for (let db = -20; db >= -100; db -= 20) {
        const y = ((db - maxDb) / (minDb - maxDb)) * height;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
        ctx.fillText(`${db}dB`, 5, y - 5);
    }
}
