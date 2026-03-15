export type ModulationType = 'OOK' | 'FSK2' | 'FSK4' | 'FSK8' | 'FSK16';
export type FECLevel = 'L' | 'M' | 'Q' | 'H';

export interface GearConfig {
  symbolDuration: number;      // 符号有效时长（秒）
  guardInterval: number;       // 保护间隔（秒）
  modulation: ModulationType;
  fecLevel: FECLevel;
  freqRange: [number, number]; // [最低频率Hz, 最高频率Hz]
}

export interface SonicCodecConfig {
  gear?: string;
  symbolDuration?: number;
  guardInterval?: number;
  modulation?: ModulationType;
  fecLevel?: FECLevel;
  freqRange?: [number, number];
  integrityThreshold?: number;
}

export interface IntegrityReport {
  passed: boolean;
  totalBlocks: number;
  decodedBlocks: number;
  completeness: number;
  confidence: number;
  totalErrorsCorrected: number;
  maxErrorsPerBlock: number;
  errorsPerBlockHistory: number[];
  estimatedSNR: number;
  suggestedGear: string;
}

/** OFDM 符号级别的详细配置（由 resolveConfig() 根据用户配置计算得出） */
export interface OFDMConfig {
  symbolDuration: number;          // 符号有效时长（秒）
  guardInterval: number;           // 保护间隔（秒）
  subcarrierSpacing: number;       // 子载波间隔（Hz），= 1/symbolDuration
  freqLow: number;                 // 最低频率（Hz）
  freqHigh: number;                // 最高频率（Hz）
  numSubcarriers: number;          // 总子载波数
  dataSubcarriers: number;         // 数据子载波数（排除导频后）
  pilotIndices: number[];          // 导频子载波的索引列表
  dataSubcarrierIndices: number[]; // 数据子载波的索引列表
  modulation: ModulationType;
  fskGroupSize: number;            // M-FSK 的 M 值（OOK 时为 1）
  numDataGroups: number;           // M-FSK 分组数
  bitsPerSymbol: number;           // 每个 OFDM 符号承载的原始 bit 数
  fftSize: number;                 // FFT 点数（2 的幂）
  grayTable: number[][];           // Gray 映射表
}

/** FEC 级别的详细配置 */
export interface FECConfig {
  level: FECLevel;
  rsN: number;          // RS 码字长度（固定 255）
  rsK: number;          // RS 数据长度（含 CRC）
  eccBytes: number;     // 校验字节数 = rsN − rsK
  dataBytes: number;    // 每块净用户数据 = rsK − 4（减去 CRC）
  correctable: number;  // 可纠正错误比例
}

/** 由 resolveConfig() 生成的完整内部配置 */
export interface ResolvedConfig {
  gearName: string;
  ofdm: OFDMConfig;
  fec: FECConfig;
  integrityThreshold: number;
}

export interface EncodeResult {
  samples: Float32Array;
  duration: number;
  effectiveRate: number;
  totalSymbols: number;
}

export interface DecodeResult {
  success: boolean;
  data?: Uint8Array;
  integrity: IntegrityReport;
}

export interface ProgressInfo {
  receivedSymbols: number;
  totalSymbols: number;
  phase: 'detecting' | 'preamble' | 'header' | 'data' | 'finished';
}
