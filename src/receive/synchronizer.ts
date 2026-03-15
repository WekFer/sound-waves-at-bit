import { ResolvedConfig } from '../core/types';
import { generateChirp, crossCorrelate, findPeak } from '../dsp/chirp';
import { PREAMBLE_CHIRP_DURATION, PREAMBLE_CHIRP_GAP } from '../core/constants';

/**
 * Preamble Synchronizer.
 * Detects chirps and recovers timing.
 */
export class Synchronizer {
  private chirpUpTemplate: Float32Array;
  private chirpDownTemplate: Float32Array;

  constructor(private config: ResolvedConfig, private sampleRate: number) {
    const { ofdm } = config;
    this.chirpUpTemplate = generateChirp(ofdm.freqLow, ofdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, false);
    this.chirpDownTemplate = generateChirp(ofdm.freqLow, ofdm.freqHigh, PREAMBLE_CHIRP_DURATION, sampleRate, true);
  }

  /**
   * Searches for the preamble in a buffer of samples.
   * Returns the index of the start of the first OFDM symbol (Reference Symbol).
   */
  public findPreamble(samples: Float32Array): number | null {
    // 1. Detect first ChirpUp
    const corr1 = crossCorrelate(samples, this.chirpUpTemplate);
    const peak1 = findPeak(corr1);

    // Threshold detection (heuristic: 10x median or 0.1 total energy)
    // For now use a simple threshold
    if (peak1.value < 5.0) return null; // Very basic threshold

    // 2. Detect second ChirpUp (expected at peak1.index + chirpDuration + gapDuration)
    const expectedOffset = Math.floor((PREAMBLE_CHIRP_DURATION + PREAMBLE_CHIRP_GAP) * this.sampleRate);
    const searchRange = Math.floor(0.05 * this.sampleRate); // 50ms search window
    
    const start2 = Math.max(0, peak1.index + expectedOffset - searchRange);
    const end2 = Math.min(samples.length, peak1.index + expectedOffset + searchRange + this.chirpUpTemplate.length);
    const corr2 = crossCorrelate(samples.slice(start2, end2), this.chirpUpTemplate);
    const peak2 = findPeak(corr2);

    if (peak2.value < 5.0) return null;

    // 3. Detect ChirpDown (expected at peak2.index + chirpDuration + gapDuration)
    const start3 = Math.max(0, start2 + peak2.index + expectedOffset - searchRange);
    const end3 = Math.min(samples.length, start2 + peak2.index + expectedOffset + searchRange + this.chirpDownTemplate.length);
    const corr3 = crossCorrelate(samples.slice(start3, end3), this.chirpDownTemplate);
    const peak3 = findPeak(corr3);

    if (peak3.value < 5.0) return null;

    // 4. Calculate timing
    // The reference symbol starts after ChirpDown (peak3) + PREAMBLE_CHIRP_DURATION
    const finalChirpEnd = start3 + peak3.index + this.chirpDownTemplate.length;
    
    // As per TECH_v4 layout: [Silence] -> [ChirpUp1] -> [Gap] -> [ChirpUp2] -> [Gap] -> [ChirpDown] -> [RefSymbol]
    // Note: The gap after ChirpDown is NOT mentioned in 4.2 text but the flow suggests sequential.
    // Let's assume RefSymbol is immediately after ChirpDown.
    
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
