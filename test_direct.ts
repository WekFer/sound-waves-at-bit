import { SonicTransmitter, SonicReceiver, encodeWAV, SonicRecorder } from './src/index';

// State Management
let currentAudioBuffer: Float32Array | null = null;
let currentWavBlob: Blob | null = null;
let currentWavUrl: string | null = null;

const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();

// DOM Elements
const encodeInput = document.getElementById('encode-input') as HTMLTextAreaElement;
const gearSelect = document.getElementById('gear-select') as HTMLSelectElement;
const btnEncode = document.getElementById('btn-encode') as HTMLButtonElement;
const btnSpeaker = document.getElementById('btn-speaker') as HTMLButtonElement;
const btnPlay = document.getElementById('btn-play') as HTMLButtonElement;
const btnDownload = document.getElementById('btn-download') as HTMLButtonElement;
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
    if (audioContext.state === 'suspended') {
        await audioContext.resume();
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

    // Small delay to let UI update
    setTimeout(() => {
        try {
            const gear = gearSelect.value;
            const tx = new SonicTransmitter({ gear: gear as any });
            const result = tx.encodeString(text, audioContext.sampleRate);

            currentAudioBuffer = result.samples;
            currentWavBlob = encodeWAV(result.samples, audioContext.sampleRate);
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

btnPlay.addEventListener('click', () => {
    if (!currentAudioBuffer) return;

    const buffer = audioContext.createBuffer(1, currentAudioBuffer.length, audioContext.sampleRate);
    buffer.getChannelData(0).set(currentAudioBuffer);

    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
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

// --- Receiver Logic ---

btnMic.addEventListener('click', async () => {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
                channelCount: 1
            }
        });
        stream.getTracks().forEach(track => track.stop());

        btnMic.innerText = 'Microphone Allowed ✓';
        btnMic.classList.replace('secondary', 'ghost');
        btnMic.disabled = true;
        btnListen.disabled = false;
    } catch (e: any) {
        alert(`Failed to access microphone: ${e.name} - ${e.message}`);
    }
});

fileInput.addEventListener('change', async (e: Event) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;

    decodeStatus.innerText = 'Loading and Decoding...';
    decodeStatus.classList.add('loading');

    try {
        const arrayBuffer = await file.arrayBuffer();
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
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

    // Small delay for UI
    setTimeout(() => {
        try {
            const gear = gearSelect.value;
            const rx = new SonicReceiver({ gear: gear as any }, audioContext.sampleRate);

            // Auto-detect expected blocks from length
            const { ofdm, fec } = rx.config;
            const symbolSamples = Math.floor((ofdm.symbolDuration + ofdm.guardInterval) * audioContext.sampleRate);

            // Be more conservative: data usually starts after ~1.0s (silence + preamble)
            const estimatedDataSamples = Math.max(0, samples.length - (audioContext.sampleRate * 1.5));
            const estimatedSymbols = Math.floor(estimatedDataSamples / symbolSamples);
            const expectedBlocks = Math.max(1, Math.ceil((estimatedSymbols * ofdm.bitsPerSymbol) / (fec.rsN * 8)));

            console.log(`[UI] Estimated symbols: ${estimatedSymbols}, Expected blocks: ${expectedBlocks}`);

            const result = rx.decode(samples, expectedBlocks);

            console.log("[UI] Decode complete. Result:", result);

            if (result.success && result.data) {
                const text = new TextDecoder().decode(result.data);
                decodeOutput.value = text;
                decodeStatus.innerText = 'Decode Success!';
            } else {
                decodeStatus.innerText = `Decode Failed (Completeness: ${(result.integrity.completeness * 100).toFixed(1)}%)`;
                if (result.data && result.data.length > 0) {
                    try {
                        const partialText = new TextDecoder().decode(result.data);
                        decodeOutput.value = `[PARTIAL] ${partialText}`;
                    } catch (e) { }
                }
                console.warn("[UI] Full Integrity Report:", result.integrity);
            }
        } catch (e: any) {
            decodeStatus.innerText = `Error: ${e.message}`;
            console.error(e);
        } finally {
            decodeStatus.classList.remove('loading');
        }
    }, 50);
}

btnListen.addEventListener('click', async () => {
    if (!isListening) {
        // Start Listening
        isListening = true;
        btnListen.innerText = 'Listening... (Click to Stop)';
        btnListen.classList.add('loading');
        recordedSamples = [];
        decodeOutput.value = '';
        decodeStatus.innerText = 'Recording from microphone...';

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
        // Stop and Decode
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
        // Flatten segments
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
