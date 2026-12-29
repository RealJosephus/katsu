const table = new Uint32Array(256)
for (let i = 0; i < table.length; i++) {
  let value = i
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  table[i] = value
}

/** PNG and ZIP use the same IEEE CRC. Pass the previous result to continue a stream. */
export function crc32(bytes: Uint8Array, previous = 0) {
  let value = ~previous
  for (const byte of bytes) value = table[(value ^ byte) & 255]! ^ (value >>> 8)
  return ~value >>> 0
}
