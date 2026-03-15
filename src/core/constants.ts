export const SCRAMBLER_SEED = 0xACE1; // 16-bit LFSR seed

export const PILOT_INTERVAL = 10; // Every 10 subcarriers, 1 is a pilot

export const TAPER_DURATION = 0.002; // 2ms for raised cosine windowing

export const PREAMBLE_SILENCE = 0.3; // 300ms
export const PREAMBLE_CHIRP_DURATION = 0.2; // 200ms
export const PREAMBLE_CHIRP_GAP = 0.05; // 50ms

export const HEADER_SYMBOLS = 2; // Number of header symbols

export const HEADER_CONFIG = {
  symbolDuration: 0.1,       // 长符号，抗多径
  guardInterval: 0.02,
  freqLow: 1500,
  freqHigh: 3500,            // 窄带，手机扬声器友好
  modulation: 'FSK2' as const, // 最简单的二进制 FSK
  // 每 bit 用 2 个子载波（一高一低），极其鲁棒
};

export const POSTAMBLE_CHIRP_COUNT = 2;
export const POSTAMBLE_SILENCE = 0.1;

export const DEFAULT_INTEGRITY_THRESHOLD = 0.2;

export const FEC_PARAMS = {
  L: { rsN: 255, rsK: 223, eccBytes: 32,  correctable: 0.063 },
  M: { rsN: 255, rsK: 191, eccBytes: 64,  correctable: 0.125 },
  Q: { rsN: 255, rsK: 155, eccBytes: 100, correctable: 0.196 },
  H: { rsN: 255, rsK: 127, eccBytes: 128, correctable: 0.251 },
};

export const GEARS = {
  '1_ultra_robust': {
    symbolDuration: 0.2,
    guardInterval: 0.04,
    modulation: 'FSK16',
    fecLevel: 'H',
    freqRange: [1500, 5500],
  },
  '2_robust': {
    symbolDuration: 0.1,
    guardInterval: 0.02,
    modulation: 'FSK8',
    fecLevel: 'Q',
    freqRange: [1000, 6000],
  },
  '3_balanced': {
    symbolDuration: 0.05,
    guardInterval: 0.01,
    modulation: 'FSK4',
    fecLevel: 'M',
    freqRange: [1000, 6000],
  },
  '4_fast': {
    symbolDuration: 0.05,
    guardInterval: 0.01,
    modulation: 'FSK2',
    fecLevel: 'L',
    freqRange: [800, 8000],
  },
  '5_turbo': {
    symbolDuration: 0.04,
    guardInterval: 0.008,
    modulation: 'OOK',
    fecLevel: 'L',
    freqRange: [600, 10000],
  },
};
