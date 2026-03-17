import { SonicTransmitter, SonicReceiver, encodeWAV, SonicRecorder } from './src/index';

// State Management
let currentAudioBuffer: Float32Array | null = null;
let currentWavBlob: Blob | null = null;
let currentWavUrl: string | null = null;

const sampleRate = 48000;
let audioContext: AudioContext | null = null;

function getAudioContext() {
    if (!audioContext) {
        audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({
            sampleRate: sampleRate
        });
    }
    return audioContext;
}

// DOM Elements
const encodeInput = document.getElementById('encode-input') as HTMLTextAreaElement;
const gearSelect = document.getElementById('gear-select') as HTMLSelectElement;
const btnEncode = document.getElementById('btn-encode') as HTMLButtonElement;
const btnSpeaker = document.getElementById('btn-speaker') as HTMLButtonElement;
const btnPlay = document.getElementById('btn-play') as HTMLButtonElement;
const btnDownload = document.getElementById('btn-download') as HTMLButtonElement;
const btnLoopback = document.getElementById('btn-loopback') as HTMLButtonElement;
const encodeStatus = document.getElementById('encode-status') as HTMLDivElement;
const encodeOutputRow = document.getElementById('encode-output-row') as HTMLDivElement;

const btnMic = document.getElementById('btn-mic') as HTMLButtonElement;
const btnUpload = document.getElementById('btn-upload') as HTMLButtonElement;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const btnListen = document.getElementById('btn-listen') as HTMLButtonElement;
const decodeOutput = document.getElementById('decode-output') as HTMLTextAreaElement;
const decodeStatus = document.getElementById('decode-status') as HTMLDivElement;

let uploadedSamples: Float32Array | null = null;
let isListening = false;
let recorder: SonicRecorder | null = null;
let recordedSamples: Float32Array[] = [];

// --- Helper: Cleanup Memory ---
function cleanupMemory() {
    if (currentWavUrl) {
        URL.revokeObjectURL(currentWavUrl);
        currentWavUrl = null;
    }
    currentWavBlob = null;
    currentAudioBuffer = null;
}

// --- Transmitter Logic ---

btnSpeaker.addEventListener('click', async () => {
    const ctx = getAudioContext();
    if (ctx.state === 'suspended') {
        await ctx.resume();
    }
    btnSpeaker.innerText = 'Speaker Ready ✓';
    btnSpeaker.classList.replace('secondary', 'ghost');
    btnSpeaker.disabled = true;
});

btnEncode.addEventListener('click', async () => {
    const text = encodeInput.value.trim();
    if (!text) {
        alert("Please enter some text!");
        return;
    }

    cleanupMemory();
    encodeStatus.innerText = 'Encoding...';
    encodeStatus.classList.add('loading');
    btnEncode.disabled = true;

    setTimeout(() => {
        try {
            const gear = gearSelect.value;
            const tx = new SonicTransmitter({ gear: gear as any }, sampleRate);
            const result = tx.encodeString(text); // Uses internal sampleRate

            currentAudioBuffer = result.samples;
            currentWavBlob = encodeWAV(result.samples, sampleRate);
            currentWavUrl = URL.createObjectURL(currentWavBlob);

            encodeStatus.innerText = `Encoded ${result.samples.length} samples (${result.duration.toFixed(2)}s)`;
            encodeStatus.classList.remove('loading');
            encodeOutputRow.style.display = 'flex';
        } catch (e: any) {
            encodeStatus.innerText = `Error: ${e.message}`;
            encodeStatus.classList.remove('loading');
        } finally {
            btnEncode.disabled = false;
        }
    }, 50);
});

btnPlay.addEventListener('click', async () => {
    if (!currentAudioBuffer) return;
    const ctx = getAudioContext();
    if (ctx.state === 'suspended') await ctx.resume();

    const buffer = ctx.createBuffer(1, currentAudioBuffer.length, sampleRate);
    buffer.getChannelData(0).set(currentAudioBuffer);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();

    btnPlay.innerText = 'Playing...';
    source.onended = () => {
        btnPlay.innerText = 'Play Signal';
    };
});

btnDownload.addEventListener('click', () => {
    if (!currentWavUrl) return;
    const a = document.createElement('a');
    a.href = currentWavUrl;
    a.download = `sonic_signal_${Date.now()}.wav`;
    a.click();
});

btnLoopback.addEventListener('click', () => {
    if (!currentAudioBuffer) return;
    decodeStatus.innerText = 'Running Loopback Test...';
    decodeStatus.classList.add('loading');
    performDecode(currentAudioBuffer);
});

// --- Receiver Logic ---

btnMic.addEventListener('click', async () => {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
            }
        });
        stream.getTracks().forEach(track => track.stop());

        btnMic.innerText = 'Microphone Allowed ✓';
        btnMic.classList.replace('secondary', 'ghost');
        btnMic.disabled = true;
        btnListen.disabled = false;
    } catch (e: any) {
        alert(`Failed to access microphone: ${e.message}`);
    }
});

fileInput.addEventListener('change', async (e: Event) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;

    decodeStatus.innerText = 'Loading and Decoding...';
    decodeStatus.classList.add('loading');

    try {
        const ctx = getAudioContext();
        const arrayBuffer = await file.arrayBuffer();
        const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
        
        // If file sample rate doesn't match, the browser will resample it for us during decodeAudioData
        uploadedSamples = audioBuffer.getChannelData(0);

        decodeStatus.innerText = `Loaded: ${file.name}. Decoding...`;
        performDecode(uploadedSamples);
    } catch (e: any) {
        decodeStatus.innerText = `Error: ${e.message}`;
        decodeStatus.classList.remove('loading');
    }
});

function performDecode(samples: Float32Array) {
    if (!samples || samples.length === 0) return;

    setTimeout(() => {
        try {
            const gear = gearSelect.value;
            const rx = new SonicReceiver({ gear: gear as any }, sampleRate);

            // In our new robust engine, decode() automatically handles header parsing
            // We can pass expectedBlocks=1 as a fallback if header fails
            const result = rx.decode(samples, 1);

            console.log("[UI] Decode complete. Result:", result);

            if (result.success && result.data) {
                const text = new TextDecoder().decode(result.data);
                decodeOutput.value = text;
                decodeStatus.innerText = 'Decode Success!';
                decodeStatus.style.color = '#4ade80';
            } else {
                decodeStatus.style.color = '#f87171';
                decodeStatus.innerText = `Decode Failed (Completeness: ${(result.integrity.completeness * 100).toFixed(1)}%)`;
                if (result.data && result.data.length > 0) {
                    try {
                        const partialText = new TextDecoder().decode(result.data);
                        decodeOutput.value = `[PARTIAL] ${partialText}`;
                    } catch (e) { }
                }
            }
        } catch (e: any) {
            decodeStatus.innerText = `Error: ${e.message}`;
            decodeStatus.style.color = '#f87171';
            console.error(e);
        } finally {
            decodeStatus.classList.remove('loading');
        }
    }, 50);
}

btnListen.addEventListener('click', async () => {
    if (!isListening) {
        isListening = true;
        btnListen.innerText = 'Listening... (Click to Stop)';
        btnListen.classList.add('loading');
        recordedSamples = [];
        decodeOutput.value = '';
        decodeStatus.innerText = 'Recording from microphone...';
        decodeStatus.style.color = '#94a3b8';

        if (!recorder) {
            recorder = new SonicRecorder((samples) => {
                recordedSamples.push(new Float32Array(samples));
            });
        }

        try {
            await recorder.start();
        } catch (e: any) {
            alert(`Recorder fail: ${e.message}`);
            stopListening();
        }
    } else {
        stopListening();
    }
});

function stopListening() {
    isListening = false;
    btnListen.innerText = 'Click to listen and decode';
    btnListen.classList.remove('loading');

    if (recorder) {
        recorder.stop();
    }

    if (recordedSamples.length > 0) {
        const totalLength = recordedSamples.reduce((acc, s) => acc + s.length, 0);
        const flatBuffer = new Float32Array(totalLength);
        let offset = 0;
        for (const s of recordedSamples) {
            flatBuffer.set(s, offset);
            offset += s.length;
        }

        decodeStatus.innerText = `Captured ${totalLength} samples. Decoding...`;
        performDecode(flatBuffer);
    } else {
        decodeStatus.innerText = 'No audio captured.';
    }
}
// --- Keyboard Shortcuts for Automation ---
window.addEventListener('keydown', (e) => {
    // Avoid triggering shortcuts when typing in textarea
    if (document.activeElement?.tagName === 'TEXTAREA') {
        if (!e.altKey) return;
    }

    if (e.altKey) {
        if (e.key >= '1' && e.key <= '5') {
            const index = parseInt(e.key) - 1;
            gearSelect.selectedIndex = index;
            console.log(`[Shortcut] Selected Gear: ${gearSelect.value}`);
        } else if (e.key.toLowerCase() === 'e') {
            btnEncode.click();
        } else if (e.key.toLowerCase() === 'l') {
            btnLoopback.click();
        } else if (e.key.toLowerCase() === 'p') {
            btnPlay.click();
        } else if (e.key.toLowerCase() === 's') {
            btnSpeaker.click();
        } else if (e.key.toLowerCase() === 'm') {
            btnMic.click();
        }
    }
});
