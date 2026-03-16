import { hannWindow } from './src/dsp/window';
import { FFTWrapper } from './src/dsp/fft';
import { AudioRecorder } from './src/receive/recorder';

const sampleRate = 48000; // Match recorder forced rate
let isProbing = false;
let targetFreq = 1500;

// Audio context for generation
let audioCtx: AudioContext | null = null;
let oscillator: OscillatorNode | null = null;
let gainNode: GainNode | null = null;

// UI Elements
const freqSlider = document.getElementById('freqSlider') as HTMLInputElement;
const freqDisplay = document.getElementById('freqDisplay') as HTMLSpanElement;
const btnToggleProbe = document.getElementById('btnToggleProbe') as HTMLButtonElement;
const btnMarkFreq = document.getElementById('btnMarkFreq') as HTMLButtonElement;
const markedList = document.getElementById('markedFrequencies') as HTMLDivElement;
const snrCanvas = document.getElementById('snrCanvas') as HTMLCanvasElement;
const snrCtx = snrCanvas.getContext('2d')!;

const valEnergy = document.getElementById('valEnergy') as HTMLSpanElement;
const energyBar = document.getElementById('energyBar') as HTMLDivElement;
const valSNR = document.getElementById('valSNR') as HTMLSpanElement;
const snrBar = document.getElementById('snrBar') as HTMLDivElement;
const statusElement = document.getElementById('status') as HTMLDivElement;
const logElement = document.getElementById('log') as HTMLDivElement;

// Analysis state
const fftSize = 4096;
const fft = new FFTWrapper(fftSize);
const windowFunc = hannWindow(fftSize);
let analysisBuffer: Float32Array = new Float32Array(0);

const snrMap = new Map<number, number>(); 
let lastSliderChange = 0;
let pendingFreqChange: any = null;
let sliderLocked = false;

function log(msg: string) {
    const div = document.createElement('div');
    div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    logElement.appendChild(div);
    logElement.scrollTop = logElement.scrollHeight;
}

// Recorder for detection
const recorder = new AudioRecorder((samples) => {
    if (!isProbing) return;
    
    // Accumulate
    const newBuf = new Float32Array(analysisBuffer.length + samples.length);
    newBuf.set(analysisBuffer);
    newBuf.set(samples, analysisBuffer.length);
    analysisBuffer = newBuf;

    if (analysisBuffer.length < fftSize) return;

    // Use latest chunk
    const chunk = analysisBuffer.slice(-fftSize);
    analysisBuffer = analysisBuffer.slice(-Math.floor(fftSize / 2)); // Shift half
    
    // Apply Window
    const input = new Float32Array(fftSize);
    for(let i=0; i<fftSize; i++) input[i] = chunk[i] * windowFunc[i];
    
    // FFT
    const { real, imag } = fft.forward(input);
    const mag = fft.magnitude(real, imag);
    
    const rate = recorder.getSampleRate() || sampleRate;
    const targetBin = Math.round((targetFreq * fftSize) / rate);
    
    const signalMag = mag[targetBin];
    
    // Estimate noise floor from median of surrounding bins (excluding +- 5 bins)
    const noiseBins: number[] = [];
    for (let i = 1; i < fftSize / 2; i++) {
        if (Math.abs(i - targetBin) > 5) {
            noiseBins.push(mag[i]);
        }
    }
    noiseBins.sort((a,b) => a-b);
    const noiseFloor = noiseBins[Math.floor(noiseBins.length / 2)] || 1e-10;
    
    const snr = 20 * Math.log10(Math.max(signalMag, 1e-10) / Math.max(noiseFloor, 1e-10));
    const energy = (signalMag * 2) / fftSize; // Normalized amplitude

    // Update Map
    snrMap.set(targetFreq, snr);
    renderSNRChart();

    // Update UI
    valEnergy.textContent = energy.toFixed(6);
    const ePercent = Math.min(100, energy * 2000); // Visual scaling
    energyBar.style.width = `${ePercent}%`;
    
    valSNR.textContent = `${snr.toFixed(1)} dB`;
    const sPercent = Math.max(0, Math.min(100, (snr + 10) / 60 * 100)); // -10dB to 50dB range
    snrBar.style.width = `${sPercent}%`;
    
    if (snr > 20 && energy > 0.0001) {
        statusElement.textContent = "Signal Clear";
        statusElement.style.color = "#4ade80";
    } else {
        statusElement.textContent = "Probing...";
        statusElement.style.color = "#94a3b8";
    }
});

function renderSNRChart() {
    const width = snrCanvas.width = snrCanvas.offsetWidth;
    const height = snrCanvas.height = snrCanvas.offsetHeight;
    if (width === 0) return;
    snrCtx.clearRect(0, 0, width, height);

    const minFreq = 200;
    const maxFreq = 8000;
    const minSNR = -10;
    const maxSNR = 50;

    const sortedFreqs = Array.from(snrMap.keys()).sort((a,b) => a-b);
    if (sortedFreqs.length < 1) return;

    snrCtx.strokeStyle = '#6366f1';
    snrCtx.lineWidth = 2;
    snrCtx.beginPath();

    let first = true;
    for (const f of sortedFreqs) {
        const s = snrMap.get(f)!;
        const x = ((f - minFreq) / (maxFreq - minFreq)) * width;
        const y = height - ((s - minSNR) / (maxSNR - minSNR)) * height;
        
        if (first) {
            snrCtx.moveTo(x, y);
            first = false;
        } else {
            snrCtx.lineTo(x, y);
        }
    }
    snrCtx.stroke();
    
    // Current Target line
    const targetX = ((targetFreq - minFreq) / (maxFreq - minFreq)) * width;
    snrCtx.setLineDash([2, 5]);
    snrCtx.strokeStyle = 'rgba(255,255,255,0.4)';
    snrCtx.beginPath();
    snrCtx.moveTo(targetX, 0);
    snrCtx.lineTo(targetX, height);
    snrCtx.stroke();
    snrCtx.setLineDash([]);
}

// --- Controls ---

freqSlider.addEventListener('input', () => {
    if (sliderLocked) return;
    
    const val = parseInt(freqSlider.value);
    freqDisplay.textContent = `${val}...`;
    freqDisplay.style.color = '#facc15';
    
    sliderLocked = true;
    setTimeout(() => {
        sliderLocked = false;
        freqDisplay.style.color = '#fff';
    }, 500);

    // 20ms actual update delay
    if (pendingFreqChange) clearTimeout(pendingFreqChange);
    pendingFreqChange = setTimeout(() => {
        targetFreq = val;
        freqDisplay.textContent = targetFreq.toString();
        if (oscillator && audioCtx) {
            log(`Adjusting Frequency: ${targetFreq}Hz`);
            oscillator.frequency.setTargetAtTime(targetFreq, audioCtx.currentTime, 0.05);
        }
    }, 20);
});

btnToggleProbe.addEventListener('click', async () => {
    if (!isProbing) {
        log(`Starting Probe Mode...`);
        isProbing = true;
        btnToggleProbe.textContent = "Stop Probe";
        btnToggleProbe.style.background = "#ef4444";
        
        if (!audioCtx) audioCtx = new AudioContext({ sampleRate: 48000 });
        if (audioCtx.state === 'suspended') await audioCtx.resume();
        
        oscillator = audioCtx.createOscillator();
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(targetFreq, audioCtx.currentTime);
        
        gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(0, audioCtx.currentTime);
        gainNode.gain.linearRampToValueAtTime(0.4, audioCtx.currentTime + 0.1);
        
        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        oscillator.start();
        
        await recorder.start();
        log(`Analyzer running at ${recorder.getSampleRate()}Hz`);
    } else {
        log("Probe Stopped.");
        isProbing = false;
        btnToggleProbe.textContent = "Start Probe";
        btnToggleProbe.style.background = "#6366f1";
        
        if (gainNode) {
            gainNode.gain.linearRampToValueAtTime(0, audioCtx!.currentTime + 0.1);
            setTimeout(() => {
                if (oscillator) oscillator.stop();
                oscillator = null;
                gainNode = null;
            }, 150);
        }
        recorder.stop();
    }
});

btnMarkFreq.addEventListener('click', () => {
    const div = document.createElement('div');
    div.style.padding = '4px 0';
    div.style.borderBottom = '1px solid #334155';
    div.textContent = `★ ${targetFreq}Hz | SNR: ${valSNR.textContent}`;
    markedList.prepend(div);
});
