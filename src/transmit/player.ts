/**
 * Simple Audio Player using Web Audio API.
 */
export class AudioPlayer {
  private context: AudioContext | null = null;

  constructor() {}

  private initContext() {
    if (!this.context) {
      this.context = new (window.AudioContext || (window as any).webkitAudioContext)({
        sampleRate: 48000
      });
    }
    if (this.context.state === 'suspended') {
      this.context.resume();
    }
  }

  /**
   * Plays PCM samples.
   */
  public async play(samples: Float32Array, sampleRate: number): Promise<void> {
    this.initContext();
    const ctx = this.context!;

    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    return new Promise((resolve) => {
      source.onended = () => resolve();
      source.start();
    });
  }

  /**
   * Stops any ongoing playback and closes context.
   */
  public close() {
    if (this.context) {
      this.context.close();
      this.context = null;
    }
  }
}
