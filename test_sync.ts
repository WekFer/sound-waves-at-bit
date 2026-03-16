import { generatePreamble } from './src/transmit/preamble-gen';
import { Synchronizer } from './src/receive/synchronizer';
import { GEARS } from './src/core/constants';
import { resolveConfig } from './src/core/config';
import { AudioPlayer } from './src/transmit/player';
import { AudioRecorder } from './src/receive/recorder';

let generatedAudio: Float32Array | null = null;
let recordedAudio: Float32Array | null = null;
let recordedChunks: Float32Array[] = [];
const sampleRate = 48000;
const player = new AudioPlayer();
const recorder = new AudioRecorder((samples) => {
    if (recordedChunks.length === 0) {
        log(`Mic active. Sample rate: ${recorder.getSampleRate()}Hz`, 'info');
    }
    recordedChunks.push(new Float32Array(samples));
});

const logElement = document.getElementById('log') as HTMLDivElement;
const statusElement = document.getElementById('status') as HTMLDivElement;
const calibGapSlider = document.getElementById('calibGap') as HTMLInputElement;
const chirpDurationSlider = document.getElementById('chirpDuration') as HTMLInputElement;
const thresholdSlider = document.getElementById('threshold') as HTMLInputElement;
const volumeSlider = document.getElementById('volume') as HTMLInputElement;

const valCalibGap = document.getElementById('valCalibGap') as HTMLSpanElement;
const valChirpDuration = document.getElementById('valChirpDuration') as HTMLSpanElement;
const valThreshold = document.getElementById('valThreshold') as HTMLSpanElement;
const valVolume = document.getElementById('valVolume') as HTMLSpanElement;

function updateVal(slider: HTMLInputElement, display: HTMLSpanElement, suffix: string = '') {
    display.textContent = slider.value + suffix;
}

calibGapSlider.addEventListener('input', () => updateVal(calibGapSlider, valCalibGap, 'ms'));
chirpDurationSlider.addEventListener('input', () => updateVal(chirpDurationSlider, valChirpDuration, 'ms'));
thresholdSlider.addEventListener('input', () => updateVal(thresholdSlider, valThreshold));
volumeSlider.addEventListener('input', () => updateVal(volumeSlider, valVolume, '%'));

function log(msg: string, type: 'info' | 'success' | 'warning' | 'error' = 'info') {
    const div = document.createElement('div');
    div.className = type;
    div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    logElement.appendChild(div);
    logElement.scrollTop = logElement.scrollHeight;
}

document.getElementById('btnGenerate')?.addEventListener('click', () => {
    const config = resolveConfig(GEARS['3_balanced'] as any);
    const gapMs = parseFloat(calibGapSlider.value);
    const chirpDurationMs = parseFloat(chirpDurationSlider.value);
    
    generatedAudio = generatePreamble(config, sampleRate, gapMs / 1000, chirpDurationMs / 1000);
    log(`Generated preamble: Duration=${chirpDurationMs}ms, CalibGap=${gapMs}ms. Length: ${generatedAudio.length} samples`, 'success');
    (document.getElementById('btnPlay') as HTMLButtonElement).disabled = false;
    (document.getElementById('btnLoopback') as HTMLButtonElement).disabled = false;
    statusElement.textContent = "Signal Generated";
});

document.getElementById('btnLoopback')?.addEventListener('click', () => {
    if (!generatedAudio) return;
    recordedAudio = new Float32Array(generatedAudio);
    log("Loopback: Signal sent directly to decoder.", 'info');
    (document.getElementById('btnAnalyze') as HTMLButtonElement).disabled = false;
    document.getElementById('btnAnalyze')?.click();
});

document.getElementById('btnPlay')?.addEventListener('click', async () => {
    if (!generatedAudio) return;
    const vol = parseInt(volumeSlider.value) / 100;
    log(`Playing (Volume: ${(vol*100).toFixed(0)}%)...`);
    const scaled = new Float32Array(generatedAudio.length);
    for(let i=0; i<generatedAudio.length; i++) scaled[i] = generatedAudio[i] * vol;
    await player.play(scaled, sampleRate);
    log("Playback finished.");
});

document.getElementById('btnRecord')?.addEventListener('click', async () => {
    const btn = document.getElementById('btnRecord') as HTMLButtonElement;
    if (btn.textContent === '3. Start Recording') {
        log("Recording started (AGC/NoiseSuppression/EchoCancel disabled)...");
        btn.textContent = 'Stop Recording';
        recordedChunks = [];
        await recorder.start();
        statusElement.textContent = "Recording...";
    } else {
        recorder.stop();
        
        // Flatten chunks
        if (recordedChunks.length > 0) {
            const totalLength = recordedChunks.reduce((acc, chunk) => acc + chunk.length, 0);
            recordedAudio = new Float32Array(totalLength);
            let offset = 0;
            for (const chunk of recordedChunks) {
                recordedAudio.set(chunk, offset);
                offset += chunk.length;
            }
            // Calculate volume
            const rms = Math.sqrt(recordedAudio.reduce((sum, s) => sum + s * s, 0) / recordedAudio.length);
            const db = 20 * Math.log10(Math.max(rms, 1e-9));
            log(`Recording stopped. Captured ${recordedAudio.length} samples. Avg Volume: ${db.toFixed(1)} dB`, db > -60 ? 'success' : 'warning');
        } else {
            log("Recording stopped. No samples captured.", 'warning');
            recordedAudio = null;
        }

        btn.textContent = '3. Start Recording';
        (document.getElementById('btnAnalyze') as HTMLButtonElement).disabled = recordedAudio === null;
        statusElement.textContent = "Recording Finished";
    }
});

document.getElementById('btnAnalyze')?.addEventListener('click', () => {
    if (!recordedAudio) return;
    const config = resolveConfig(GEARS['3_balanced'] as any);
    
    const gapMs = parseFloat(calibGapSlider.value);
    const chirpDurationMs = parseFloat(chirpDurationSlider.value);
    const threshold = parseFloat(thresholdSlider.value);

    const synchronizer = new Synchronizer(config, sampleRate, chirpDurationMs / 1000);
    
    log("Analyzing recording...");
    const result = synchronizer.findPreamble(recordedAudio, gapMs / 1000, threshold);
    
    if (result) {
        log(`Sync Success!`, 'success');
        log(`Peaks: ${result.peaks.map(p => p.toFixed(3)).join(', ')}`, 'info');
        log(`Reference Symbol starts at: ${result.startPos} (${(result.startPos/sampleRate).toFixed(3)}s)`, 'info');
        
        if (result.calibPos !== -1) {
            log(`Calibration Tone found at: ${result.calibPos}`, 'success');
            log(`Precision verified.`, 'success');
        } else {
            log(`Calibration Tone NOT found!`, 'error');
        }
    } else {
        log("Sync Failed: Preamble not detected.", 'error');
    }
});
