import { ResolvedConfig, SonicCodecConfig, OFDMConfig, FECConfig } from './types';
import { DEFAULT_INTEGRITY_THRESHOLD, PILOT_INTERVAL, FEC_PARAMS, GEARS, HEADER_CONFIG } from './constants';

/**
 * Resolves the configuration for the robust header.
 */
export function resolveHeaderConfig(): ResolvedConfig {
  return resolveConfig({
    symbolDuration: HEADER_CONFIG.symbolDuration,
    guardInterval: HEADER_CONFIG.guardInterval,
    modulation: HEADER_CONFIG.modulation,
    freqRange: [HEADER_CONFIG.freqLow, HEADER_CONFIG.freqHigh],
    fecLevel: 'L', // FEC is actually not used for header in current implementation, but we need a valid level
  });
}

/**
 * Generates Gray code table for M-FSK.
 * Returns a 2D array where each entry is an array of bits (0 or 1).
 */
function generateGrayTable(m: number): number[][] {
  const table: number[][] = [];
  const numBits = Math.log2(m);
  for (let i = 0; i < m; i++) {
    const gray = i ^ (i >> 1);
    const bits: number[] = [];
    for (let b = numBits - 1; b >= 0; b--) {
      bits.push((gray >> b) & 1);
    }
    table.push(bits);
  }
  return table;
}

/**
 * Resolves full internal configuration.
 */
export function resolveConfig(userConfig?: SonicCodecConfig): ResolvedConfig {
  const gearName = userConfig?.gear || '3_balanced';
  const gearPreset = (GEARS as any)[gearName] || GEARS['3_balanced'];

  const symbolDuration = userConfig?.symbolDuration ?? gearPreset.symbolDuration;
  const guardInterval = userConfig?.guardInterval ?? gearPreset.guardInterval;
  const modulation = userConfig?.modulation ?? gearPreset.modulation;
  const fecLevel = userConfig?.fecLevel ?? gearPreset.fecLevel;
  const freqRange = userConfig?.freqRange ?? gearPreset.freqRange;

  const subcarrierSpacing = 1 / symbolDuration;
  const freqLow = freqRange[0];
  const freqHigh = freqRange[1];
  const bandwidth = freqHigh - freqLow;
  const numSubcarriers = Math.floor(bandwidth / subcarrierSpacing);

  const pilotIndices: number[] = [];
  const dataSubcarrierIndices: number[] = [];
  for (let i = 0; i < numSubcarriers; i++) {
    if (i % PILOT_INTERVAL === 0) {
      pilotIndices.push(i);
    } else {
      dataSubcarrierIndices.push(i);
    }
  }

  const fskGroupSize = modulation === 'OOK' ? 1 : parseInt(modulation.replace('FSK', ''));
  const numDataGroups = Math.floor(dataSubcarrierIndices.length / fskGroupSize);
  const dataSubcarriersUsed = numDataGroups * fskGroupSize;
  const bitsPerGroup = modulation === 'OOK' ? 1 : Math.log2(fskGroupSize);
  const bitsPerSymbol = numDataGroups * bitsPerGroup;

  // Find next power of 2 for FFT size based on minimum frequency resolution
  // We need at least 1 bin per subcarrier spacing (e.g. 20Hz spacing needs Fs/N <= 20)
  // Since resolveConfig doesn't know sampleRate, we assume a worst-case standard max sampleRate of 48000
  const maxAssumedSampleRate = 48000;
  const minFFTSize = maxAssumedSampleRate / subcarrierSpacing;
  let fftSize = 512;
  while (fftSize < minFFTSize) fftSize <<= 1;

  const ofdm: OFDMConfig = {
    symbolDuration,
    guardInterval,
    subcarrierSpacing,
    freqLow,
    freqHigh,
    numSubcarriers,
    dataSubcarriers: dataSubcarriersUsed,
    pilotIndices,
    dataSubcarrierIndices: dataSubcarrierIndices.slice(0, dataSubcarriersUsed),
    modulation,
    fskGroupSize,
    numDataGroups,
    bitsPerSymbol,
    fftSize,
    grayTable: generateGrayTable(fskGroupSize),
  };

  const fecParams = (FEC_PARAMS as any)[fecLevel];
  const fec: FECConfig = {
    level: fecLevel,
    rsN: fecParams.rsN,
    rsK: fecParams.rsK,
    eccBytes: fecParams.eccBytes,
    dataBytes: fecParams.rsK - 4,
    correctable: fecParams.correctable,
  };

  return {
    gearName,
    ofdm,
    fec,
    integrityThreshold: userConfig?.integrityThreshold ?? DEFAULT_INTEGRITY_THRESHOLD,
  };
}
