import { imageEnd } from '../formats/kk/png'
import { assertOrigin, type ByteSource } from '../io/source'
import type { WardrobeMember } from './wardrobePackage'
import { readZipDirectory } from './zip'
import { readZipEntry } from './zipContent'

// The redirector names every override ".png", even when LoadImage receives
// JPEG bytes. Read dimensions before asking the browser to allocate a bitmap.
function dimensions(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    imageEnd(bytes)
    return { type: 'image/png', width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Unsupported wardrobe image format')
  let pos = 2
  while (pos < bytes.length) {
    if (bytes[pos++] !== 0xff) break
    while (bytes[pos] === 0xff) pos++
    const marker = bytes[pos++]
    if (marker === undefined || marker === 0xda || marker === 0xd9 || pos + 2 > bytes.length) break
    const length = view.getUint16(pos)
    if (length < 2 || length > bytes.length - pos) break
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (length < 11 || length !== 8 + bytes[pos + 7]! * 3) break
      return { type: 'image/jpeg', height: view.getUint16(pos + 3), width: view.getUint16(pos + 5) }
    }
    pos += length
  }
  throw new Error('Invalid or unsupported wardrobe JPEG')
}

/** Preserve the encoded file, including ancillary data. Source identity,
 * ordinal, physical location and CRC must all match before exposing bytes. */
export async function readWardrobeImage(
  source: ByteSource,
  member: WardrobeMember,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  assertOrigin(source, member.record)
  const { entries } = await readZipDirectory(source, signal)
  const entry = entries[member.ordinal]
  if (
    !entry ||
    member.kind !== 'image' ||
    !member.path.endsWith('.png') ||
    entry.name.replaceAll('\\', '/') !== member.path ||
    entry.localOffset !== member.offset ||
    entry.record.offset !== member.record.offset ||
    entry.record.length !== member.record.length
  )
    throw new Error('Mismatched wardrobe image record')
  const bytes = await readZipEntry(source, entry, signal)
  signal?.throwIfAborted()
  const { type, width, height } = dimensions(bytes)
  if (!width || !height || Math.max(width, height) > 16384 || width * height > 32 * 1024 * 1024)
    throw new RangeError('Invalid wardrobe image dimensions')
  return {
    blob: new Blob([bytes], { type }),
    width,
    height,
    repeat: !member.path.includes('clamp'),
    mipCount: 1 + Math.floor(Math.log2(Math.max(width, height))),
  }
}
