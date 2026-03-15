import { ResolvedConfig } from '../core/types';
import { generateChirp, crossCorrelate, findPeak } from '../dsp/chirp';
import { PREAMBLE_CHIRP_DURATION, PREAMBLE_CHIRP_GAP } from '../core/constants';
import { resolveHeaderConfig } from '../core/config.ts';

/**
 * Preamble Synchronizer.
 * Detects chirps and recovers timing.
 */
export class Synchronizer {
  private chirpUpTemplate: Float32Array;
  private chirpDownTemplate: Float32Array;

  private config: ResolvedConfig;
  private sampleRate: number;
  constructor(config: ResolvedConfig, sampleRate: number) {
    this.config = config;
    this.sampleRate = sampleRate;
    const hConfig = resolveHeaderConfig(sampleRate);
    const { ofdm: hOfdm } = hConfig;
    this.chirpUpTemplate = generateChirp(hOfdm.freqLow, hOfdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, false);
    this.chirpDownTemplate = generateChirp(hOfdm.freqLow, hOfdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, true);
  }

  /**
   * Searches for the preamble in a buffer of samples.
   * Returns the index of the start of the first OFDM symbol (Reference Symbol).
   */
  public findPreamble(samples: Float32Array): number | null {
    // 1. Detect first ChirpUp (Search first 10 seconds for robustness in files)
    const searchLimit = Math.min(samples.length, this.sampleRate * 10);
    const corr1 = crossCorrelate(samples.slice(0, searchLimit), this.chirpUpTemplate);
    const peak1 = findPeak(corr1);

    // Threshold detection is done later for all peaks

    // 2. Detect second ChirpUp (expected at peak1.index + chirpDuration + gapDuration)
    const expectedOffset = Math.floor((PREAMBLE_CHIRP_DURATION + PREAMBLE_CHIRP_GAP) * this.sampleRate);
    const searchRange = Math.floor(0.1 * this.sampleRate); // Increased search window to 100ms
    
    const start2 = Math.max(0, peak1.index + expectedOffset - searchRange);
    const end2 = Math.min(samples.length, peak1.index + expectedOffset + searchRange + this.chirpUpTemplate.length);
    const corr2 = crossCorrelate(samples.slice(start2, end2), this.chirpUpTemplate);
    const peak2 = findPeak(corr2);

    // 3. Detect ChirpDown (expected at peak2.index + chirpDuration + gapDuration)
    const start3 = Math.max(0, start2 + peak2.index + expectedOffset - searchRange);
    const end3 = Math.min(samples.length, start2 + peak2.index + expectedOffset + searchRange + this.chirpDownTemplate.length);
    const corr3 = crossCorrelate(samples.slice(start3, end3), this.chirpDownTemplate);
    const peak3 = findPeak(corr3);

    // Threshold detection
    if (peak1.value < 0.5 || peak2.value < 0.5 || peak3.value < 0.5) {
      console.warn(`[Sync] Peaks too low: P1=${peak1.value.toFixed(2)}, P2=${peak2.value.toFixed(2)}, P3=${peak3.value.toFixed(2)}. P1_idx=${peak1.index}`);
      return null;
    }

    console.log(`[Sync] Synchronized! Peaks: ${peak1.value.toFixed(2)}, ${peak2.value.toFixed(2)}, ${peak3.value.toFixed(2)} at ${peak3.index}`);

    // 4. Calculate timing
    // The reference symbol starts immediately after ChirpDown (peak3)
    const finalChirpEnd = start3 + peak3.index + this.chirpDownTemplate.length;
    
    return finalChirpEnd;
  }

  /**
   * Estimates sampling rate offset or time scaling between tx and rx.
   */
  public estimateClockDrift(peak1Idx: number, peak2Idx: number): number {
    const actualSamples = peak2Idx - peak1Idx;
    const expectedSamples = (PREAMBLE_CHIRP_DURATION + PREAMBLE_CHIRP_GAP) * this.sampleRate;
    return actualSamples / expectedSamples;
  }
}
