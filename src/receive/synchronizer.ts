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
   * Searches for the preamble in a buffer of samples.
   * Returns the index of the start of the first OFDM symbol (Reference Symbol).
   */
  public findPreamble(
    samples: Float32Array, 
    overrideCalibGap?: number,
    overrideThreshold?: number
  ): { startPos: number; calibPos: number; peaks: number[] } | null {
    // 1. Calculate correlations for the whole segment (or first 10s)
    // Search within 3 seconds — sufficient for direct tests and avoids float precision
    // blow‑up that occurs when the sliding‑window energy accumulator runs for tens‑of‑thousands
    // of iterations in the FFT‑based NCC path.
    const searchLimit = Math.min(samples.length, this.sampleRate * 3);
    const searchBuffer = samples.slice(0, searchLimit);
    
    const corrUp = crossCorrelate(searchBuffer, this.chirpUpTemplate);
    const corrDown = crossCorrelate(searchBuffer, this.chirpDownTemplate);
    
    // 2. Combined detection quantity
    const combined = new Float32Array(corrUp.length);
    for (let i = 0; i < combined.length; i++) {
        combined[i] = Math.abs(corrUp[i]) * Math.abs(corrDown[i]);
    }

    // 3. Search for repeating peaks
    const peaks: { index: number; value: number }[] = [];
    const minGap = Math.floor((this.chirpDuration + PREAMBLE_CHIRP_GAP * 0.5) * this.sampleRate);
    const maxGap = Math.floor((this.chirpDuration + PREAMBLE_CHIRP_GAP * 1.5) * this.sampleRate);
    
    // Find all potential peaks in combined metric
    const threshold = overrideThreshold !== undefined ? overrideThreshold : 0.1;
    for (let i = 1; i < combined.length - 1; i++) {
      if (combined[i] > threshold && combined[i] > combined[i - 1] && combined[i] > combined[i + 1]) {
        // If it's a new peak and far enough from last peak
        if (peaks.length === 0 || i - peaks[peaks.length - 1].index > minGap) {
          peaks.push({ index: i, value: combined[i] });
        } else if (combined[i] > peaks[peaks.length - 1].value) {
          // Replace with higher peak in same neighborhood
          peaks[peaks.length - 1] = { index: i, value: combined[i] };
        }
      }
    }
    console.log(`[Sync] Found ${peaks.length} potential peaks above threshold.`);

    // Look for sequence of 3 peaks with correct spacing
    let syncIndex = -1;
    let preamblePeaks: number[] = [];
    for (let i = 0; i <= peaks.length - 3; i++) {
        const d1 = peaks[i+1].index - peaks[i].index;
        const d2 = peaks[i+2].index - peaks[i+1].index;
        const expected = (this.chirpDuration + PREAMBLE_CHIRP_GAP) * this.sampleRate;
        
        if (Math.abs(d1 - expected) < 0.05 * expected && Math.abs(d2 - expected) < 0.05 * expected) {
            syncIndex = peaks[i+2].index;
            preamblePeaks = [peaks[i].value, peaks[i+1].value, peaks[i+2].value];
            break;
        }
    }

    if (syncIndex === -1) {
        console.warn(`[Sync] Failed to find 3 consecutive peaks. Found ${peaks.length} peaks total.`);
        return null;
    }

    const preambleEndPos = syncIndex + this.chirpUpTemplate.length;
    
    // We no longer use a calibration tone. The reference symbol starts after the last chirp's gap.
    // In generatePreamble: 3x [Chirp + Gap] -> [RefSymbol]
    // preambleEndPos is the end of the 3rd chirp.
    const refStartPos = preambleEndPos + Math.floor(PREAMBLE_CHIRP_GAP * this.sampleRate);
    
    console.log(`[Sync] Success! Peaks: ${preamblePeaks.map(p=>p.toFixed(3)).join(',')}.`);

    return { startPos: refStartPos, calibPos: -1, peaks: preamblePeaks };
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
