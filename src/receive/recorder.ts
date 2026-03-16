/**
 * Real-time Recorder using AudioWorklet.
 */
export class AudioRecorder {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;

  constructor(private callback: (samples: Float32Array) => void) { }

  /**
   * Starts recording from microphone.
   */
  public async start(deviceId?: string): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1
      }
    });
    this.context = new (window.AudioContext || (window as any).webkitAudioContext)({
      sampleRate: 48000 // Force 48k for consistency, or let browser decide
    });

    if (this.context.state === 'suspended') {
      await this.context.resume();
    }

    // In a real production app, the worklet code should be in a separate file.
    // Here we use a Blob to inline it for simplicity in MVP.
    const workletCode = `
      class SonicProcessor extends AudioWorkletProcessor {
        process(inputs, outputs, parameters) {
          const input = inputs[0];
          if (input.length > 0) {
            const channelData = input[0];
            this.port.postMessage(channelData);
          }
          return true;
        }
      }
      registerProcessor('sonic-processor', SonicProcessor);
    `;
    const blob = new Blob([workletCode], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);

    await this.context.audioWorklet.addModule(url);
    this.source = this.context.createMediaStreamSource(this.stream);
    this.worklet = new AudioWorkletNode(this.context, 'sonic-processor');

    this.worklet.port.onmessage = (event) => {
      this.callback(event.data);
    };

    this.source.connect(this.worklet);
    this.worklet.connect(this.context.destination); // For loopback/visualizer if needed, usually just process.
  }

  /**
   * Stops recording and releases resources.
   */
  public stop(): void {
    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }
    if (this.context) {
      this.context.close();
      this.context = null;
    }
    this.source = null;
    this.worklet = null;
  }

  public getSampleRate(): number {
    return this.context?.sampleRate || 0;
  }
}
