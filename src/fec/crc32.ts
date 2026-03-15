/**
 * CRC-32 (IEEE 802.3) implementation.
 */

const CRC_TABLE = new Int32Array(256);

for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c;
}

/**
 * Calculates CRC-32 for a byte array.
 */
export function crc32(data: Uint8Array): number {
  let crc = -1;
  for (let i = 0; i < data.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ data[i]) & 0xFF];
  }
  return (crc ^ -1) >>> 0;
}

/**
 * Appends 4-byte CRC-32 to a byte array.
 */
export function appendCrc32(data: Uint8Array): Uint8Array {
  const result = new Uint8Array(data.length + 4);
  result.set(data);
  const checksum = crc32(data);
  result[data.length] = (checksum >>> 24) & 0xFF;
  result[data.length + 1] = (checksum >>> 16) & 0xFF;
  result[data.length + 2] = (checksum >>> 8) & 0xFF;
  result[data.length + 3] = checksum & 0xFF;
  return result;
}

/**
 * Verifies and removes 4-byte CRC-32 from a byte array.
 */
export function verifyCrc32(data: Uint8Array): Uint8Array | null {
  if (data.length < 4) return null;
  const payload = data.slice(0, -4);
  const checksum = crc32(payload);
  const storedChecksum = (data[data.length - 4] << 24) |
                         (data[data.length - 3] << 16) |
                         (data[data.length - 2] << 8) |
                         (data[data.length - 1]);
  
  return (checksum === (storedChecksum >>> 0)) ? payload : null;
}
