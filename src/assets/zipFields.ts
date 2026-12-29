import { crc32 } from '../io/crc32'

export function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

export function uint64(data: DataView, offset: number) {
  const value = data.getBigUint64(offset, true)
  if (value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RangeError('ZIP64 value exceeds the addressable byte range')
  return Number(value)
}

function extraFields(bytes: Uint8Array) {
  const fields = new Map<number, Uint8Array>()
  const data = view(bytes)
  let at = 0
  while (at < bytes.length) {
    if (at + 4 > bytes.length) throw new Error('Truncated ZIP extra header')
    const type = data.getUint16(at, true)
    const length = data.getUint16(at + 2, true)
    at += 4
    if (at + length > bytes.length) throw new Error('Truncated ZIP extra field')
    if (type === 1 || type === 0x7075) {
      if (fields.has(type)) throw new Error('Repeated ZIP extra field: ' + type)
      fields.set(type, bytes.subarray(at, at + length))
    }
    at += length
  }
  return fields
}

// The upper half of the ZIP default code page is not available in TextDecoder.
const cp437 =
  '\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5' +
  '\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00a2\u00a3\u00a5\u20a7\u0192' +
  '\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u2310\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb' +
  '\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510' +
  '\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567' +
  '\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c\u2588\u2584\u258c\u2590\u2580' +
  '\u03b1\u00df\u0393\u03c0\u03a3\u03c3\u00b5\u03c4\u03a6\u0398\u03a9\u03b4\u221e\u03c6\u03b5\u2229' +
  '\u2261\u00b1\u2265\u2264\u2320\u2321\u00f7\u2248\u00b0\u2219\u00b7\u221a\u207f\u00b2\u25a0\u00a0'
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function decodeName(bytes: Uint8Array, flags: number, unicode?: Uint8Array) {
  if (flags & 0x800) return { name: utf8.decode(bytes), encoding: 'utf-8' as const }
  if (
    unicode &&
    unicode.length >= 5 &&
    unicode[0] === 1 &&
    view(unicode).getUint32(1, true) === crc32(bytes)
  ) {
    return { name: utf8.decode(unicode.subarray(5)), encoding: 'unicode-path' as const }
  }
  let name = ''
  for (const byte of bytes) {
    name += byte < 128 ? String.fromCharCode(byte) : cp437[byte - 128]
  }
  return { name, encoding: 'cp437' as const }
}

/** PKWARE APPNOTE 4.5.3 only includes the fields whose narrow slots overflowed. */
export function memberFields(
  header: DataView,
  name: Uint8Array,
  extra: Uint8Array,
  local: boolean,
) {
  const base = local ? 6 : 8
  const flags = header.getUint16(base, true)
  const method = header.getUint16(base + 2, true)
  const checksum = header.getUint32(base + 8, true)
  let packedSize = header.getUint32(base + 12, true)
  let size = header.getUint32(base + 16, true)
  let disk = local ? 0 : header.getUint16(34, true)
  let localOffset = local ? 0 : header.getUint32(42, true)
  const fields = extraFields(extra)
  const wide = fields.get(1)
  let cursor = 0
  function extend(width: 4 | 8) {
    if (!wide || cursor + width > wide.length) throw new Error('Missing ZIP64 member field')
    const offset = cursor
    cursor += width
    return width === 4 ? view(wide).getUint32(offset, true) : uint64(view(wide), offset)
  }
  if (size === 0xffffffff) size = extend(8)
  if (packedSize === 0xffffffff) packedSize = extend(8)
  const wideSizes = cursor !== 0
  if (local && wideSizes && cursor !== 16)
    throw new Error('ZIP64 local header must include both sizes')
  if (localOffset === 0xffffffff) localOffset = extend(8)
  if (disk === 0xffff) disk = extend(4)
  if (disk) throw new Error('Multi-disk ZIP members are unsupported')
  if (wide && cursor !== wide.length) throw new Error('Unexpected ZIP64 member field')
  const decoded = decodeName(name, flags, fields.get(0x7075))
  return { ...decoded, flags, method, checksum, packedSize, size, localOffset, wideSizes }
}
