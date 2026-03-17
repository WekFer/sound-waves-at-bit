import { ResolvedConfig } from '../core/types';
import { generateChirp, crossCorrelate, findPeak } from '../dsp/chirp';
import { 
  PREAMBLE_CHIRP_DURATION, 
  PREAMBLE_CHIRP_GAP,
  CALIBRATION_FREQ,
  CALIBRATION_GAP_BEFORE,
  CALIBRATION_DURATION
} from '../core/constants';
import { resolveHeaderConfig } from '../core/config';

/**
 * Preamble Synchronizer.
 * Detects chirps and recovers timing.
 */
export class Synchronizer {
  private chirpUpTemplate: Float32Array;
  private chirpDownTemplate: Float32Array;

  private config: ResolvedConfig;
  private sampleRate: number;
  private chirpDuration: number;

  constructor(config: ResolvedConfig, sampleRate: number, overrideChirpDuration?: number) {
    this.config = config;
    this.sampleRate = sampleRate;
    this.chirpDuration = overrideChirpDuration !== undefined ? overrideChirpDuration : PREAMBLE_CHIRP_DURATION;

    const hConfig = resolveHeaderConfig(sampleRate);
    const { ofdm: hOfdm } = hConfig;
    this.chirpUpTemplate = generateChirp(hOfdm.freqLow, hOfdm.freqHigh, this.chirpDuration, sampleRate, false);
    this.chirpDownTemplate = generateChirp(hOfdm.freqLow, hOfdm.freqHigh, this.chirpDuration, sampleRate, true);
  }

  /**
   * Parabolic sub-sample peak refinement.
   * Returns fractional sample index of the true peak using 3-point parabola fit.
   */
  private refinePeak(corr: Float32Array, idx: number): number {
    if (idx <= 0 || idx >= corr.length - 1) return idx;
    const y0 = Math.abs(corr[idx - 1]);
    const y1 = Math.abs(corr[idx]);
    const y2 = Math.abs(corr[idx + 1]);
    const denom = y0 - 2 * y1 + y2;
    if (denom === 0) return idx;
    return idx + 0.5 * (y0 - y2) / denom;
  }

  /**
   * Searches for the preamble in a buffer of samples.
   * Returns the index of the start of the first OFDM symbol (after preamble gap),
   * plus an estimated clockDrift ratio (rx/tx sample clock ratio).
   */
  public findPreamble(
    samples: Float32Array, 
    overrideCalibGap?: number,
    overrideThreshold?: number
  ): { startPos: number; calibPos: number; peaks: number[]; clockDrift: number } | null {
    // Search within 3 seconds — sufficient for direct tests and avoids float precision
    // blow-up that occurs when the sliding-window energy accumulator runs for
    // tens-of-thousands of iterations.
    const searchLimit = Math.min(samples.length, this.sampleRate * 3);
    const searchBuffer = samples.slice(0, searchLimit);
    
    const corrUp   = crossCorrelate(searchBuffer, this.chirpUpTemplate);
    const corrDown = crossCorrelate(searchBuffer, this.chirpDownTemplate);
    
    // Combined detection metric
    const combined = new Float32Array(corrUp.length);
    for (let i = 0; i < combined.length; i++) {
      combined[i] = Math.abs(corrUp[i]) * Math.abs(corrDown[i]);
    }

    // Find all candidate peaks above threshold, enforcing minimum spacing
    const peaks: { index: number; value: number }[] = [];
    const minGap = Math.floor((this.chirpDuration + PREAMBLE_CHIRP_GAP * 0.5) * this.sampleRate);
    const threshold = overrideThreshold !== undefined ? overrideThreshold : 0.1;

    for (let i = 1; i < combined.length - 1; i++) {
      if (combined[i] > threshold && combined[i] > combined[i - 1] && combined[i] > combined[i + 1]) {
        if (peaks.length === 0 || i - peaks[peaks.length - 1].index > minGap) {
          peaks.push({ index: i, value: combined[i] });
        } else if (combined[i] > peaks[peaks.length - 1].value) {
          peaks[peaks.length - 1] = { index: i, value: combined[i] };
        }
      }
    }
    console.log(`[Sync] Found ${peaks.length} potential peaks above threshold.`);

    // Look for sequence of 3 peaks with correct spacing (±5%)
    const expectedSpacing = (this.chirpDuration + PREAMBLE_CHIRP_GAP) * this.sampleRate;
    let matchIdx = -1;

    for (let i = 0; i <= peaks.length - 3; i++) {
      const d1 = peaks[i+1].index - peaks[i].index;
      const d2 = peaks[i+2].index - peaks[i+1].index;
      if (Math.abs(d1 - expectedSpacing) < 0.05 * expectedSpacing &&
          Math.abs(d2 - expectedSpacing) < 0.05 * expectedSpacing) {
        matchIdx = i;
        break;
      }
    }

    if (matchIdx === -1) {
      console.warn(`[Sync] Failed to find 3 consecutive peaks. Found ${peaks.length} peaks total.`);
      return null;
    }

    // Sub-sample refinement of each chirp peak position
    const p0 = this.refinePeak(combined, peaks[matchIdx].index);
    const p1 = this.refinePeak(combined, peaks[matchIdx + 1].index);
    const p2 = this.refinePeak(combined, peaks[matchIdx + 2].index);
    const w0 = peaks[matchIdx].value;
    const w1 = peaks[matchIdx + 1].value;
    const w2 = peaks[matchIdx + 2].value;

    // Clock drift: ratio of actual inter-chirp spacing to nominal.
    // Derived from the first and last peaks for best accuracy.
    const actualSpacing = (p2 - p0) / 2;
    const clockDrift = actualSpacing / expectedSpacing;

    // Weighted average of three independent startPos estimates.
    // Each refined peak independently predicts where the data starts:
    //   startPos = peakPos + chirpLen + gap  (adjusting for how many more chirps follow)
    const chirpLen = this.chirpUpTemplate.length;
    const gapSamples = PREAMBLE_CHIRP_GAP * this.sampleRate;
    const est0 = p0 + 2 * expectedSpacing + chirpLen + gapSamples;
    const est1 = p1 + 1 * expectedSpacing + chirpLen + gapSamples;
    const est2 = p2 +                        chirpLen + gapSamples;
    const wSum = w0 + w1 + w2;
    const refinedStartPos = Math.round((est0 * w0 + est1 * w1 + est2 * w2) / wSum);

    const preamblePeaks = [w0, w1, w2];
    console.log(`[Sync] Success! Peaks: ${preamblePeaks.map(p => p.toFixed(3)).join(',')}.`);
    console.log(`[Sync] ClockDrift: ${clockDrift.toFixed(6)}, startPos: ${refinedStartPos}`);

    return { startPos: refinedStartPos, calibPos: -1, peaks: preamblePeaks, clockDrift };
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


/**
 * Goertzel algorithm to detect energy at a specific frequency.
 */
export function goertzelEnergy(samples: Float32Array, targetFreq: number, sampleRate: number): number {
  const k = (samples.length * targetFreq) / sampleRate;
  const omega = (2 * Math.PI * k) / samples.length;
  const sine = Math.sin(omega);
  const cosine = Math.cos(omega);
  const coeff = 2 * cosine;

  let q0 = 0, q1 = 0, q2 = 0;
  for (let i = 0; i < samples.length; i++) {
    q0 = coeff * q1 - q2 + samples[i];
    q2 = q1;
    q1 = q0;
  }

  const magnitude = q1 * q1 + q2 * q2 - coeff * q1 * q2;
  return magnitude;
}

/**
 * Detects the calibration tone in a buffer.
 */
export function detectCalibrationTone(
  samples: Float32Array,
  searchStart: number,
  sampleRate: number,
  targetFreq: number,
  threshold: number = 0.1
): number | null {
  const windowSize = Math.floor(0.02 * sampleRate); // 20ms window
  const step = Math.floor(0.002 * sampleRate);      // 2ms step
  
  let maxEnergy = 0;
  let maxPos = -1;
  
  // Search for 100ms window
  const searchEnd = Math.min(samples.length, searchStart + Math.floor(0.15 * sampleRate));

  for (let pos = searchStart; pos + windowSize < searchEnd; pos += step) {
    const window = samples.subarray(pos, pos + windowSize);
    const energy = goertzelEnergy(window, targetFreq, sampleRate);
    if (energy > maxEnergy) {
      maxEnergy = energy;
      maxPos = pos;
    }
  }
  
  if (maxEnergy < threshold) {
    console.warn(`[Calib] Calibration tone not found. Max energy: ${maxEnergy.toFixed(4)}`);
    return null;
  }
  return maxPos;
}
