import type { ByteSource } from '../../io/source'

function invalid(offset: number): never {
  throw new Error('Invalid PNG boundary at byte ' + offset)
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return ~crc >>> 0
}

// Validate the container boundaries. Compressed pixels are neither copied nor decoded here.
function* boundary(size: number): Generator<[number, number], number, Uint8Array> {
  if (size < 33) invalid(0)
  const header = yield [0, 33]
  const view = new DataView(header.buffer, header.byteOffset, header.length)
  if (view.getBigUint64(0) !== 0x89504e470d0a1a0an) invalid(0)
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) invalid(8)
  if (!view.getUint32(16) || !view.getUint32(20)) invalid(16)
  if (view.getUint32(29) !== crc32(header.subarray(12, 29))) invalid(29)

  let offset = header.length
  let pixels = false
  for (let count = 0; count < 65536; count++) {
    if (size - offset < 12) invalid(offset)
    const bytes = yield [offset, 8]
    const chunk = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
    const length = chunk.getUint32(0)
    if (length > 0x7fffffff || length > size - offset - 12) invalid(offset)
    const type = chunk.getUint32(4)
    if (type === 0x49484452) invalid(offset)
    if (type === 0x49444154 && length) pixels = true
    if (type === 0x49454e44) {
      if (length !== 0 || !pixels) invalid(offset)
      const crc = yield [offset + 8, 4]
      if (new DataView(crc.buffer, crc.byteOffset, crc.length).getUint32(0) !== 0xae426082)
        invalid(offset + 8)
      return offset + 12
    }
    offset += 12 + length
  }
  throw new Error('PNG chunk limit exceeded at byte ' + offset)
}

export function imageEnd(bytes: Uint8Array) {
  const request = boundary(bytes.length)
  let step = request.next()
  while (!step.done) {
    const [offset, length] = step.value
    step = request.next(bytes.subarray(offset, offset + length))
  }
  return step.value
}

export async function pngEnd(source: ByteSource, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const request = boundary(source.size)
  let step = request.next()
  while (!step.done) {
    const [offset, length] = step.value
    step = request.next(await source.read(offset, length, signal))
  }
  return step.value
}

export const editions: ReadonlyMap<string, string> = new Map([
  ['\u3010KoiKatuChara\u3011', 'KK'],
  ['\u3010KoiKatuCharaSP\u3011', 'KK SP'],
  ['\u3010KoiKatuCharaSun\u3011', 'KKS'],
])

export const outfitMarker = '\u3010KoiKatuClothes\u3011'
export const studioVersions: ReadonlySet<string> = new Set(['1.0.0', '1.0.3', '1.0.4.2'])

export async function cardKind(
  source: ByteSource,
  signal?: AbortSignal,
): Promise<'character' | 'outfit' | 'studio'> {
  const offset = await pngEnd(source, signal)
  const bytes = await source.read(offset, 26, signal)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const versionLength = view.getUint8(0)
  if (versionLength === 5 || versionLength === 7) {
    const version = new TextDecoder().decode(bytes.subarray(1, 1 + versionLength))
    if (studioVersions.has(version)) return 'studio'
  }
  const length = view.getUint8(4)
  if (view.getInt32(0, true) === 100 && length <= 21) {
    const marker = new TextDecoder('utf-8', { ignoreBOM: true }).decode(
      bytes.subarray(5, 5 + length),
    )
    if (editions.has(marker)) return 'character'
    if (marker === outfitMarker) return 'outfit'
  }
  throw new Error('Unsupported PNG card at byte ' + offset)
}
