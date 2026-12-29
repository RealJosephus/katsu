import { PackedReader } from '../kk/pack'
import { imageEnd, outfitMarker } from '../kk/png'

interface Extent {
  readonly offset: number
  readonly length: number
}

export interface Outfit {
  readonly version: string
  readonly name: string
  /** Absolute offset and byte count of the complete length-prefixed name. */
  readonly offset: number
  readonly nameLength: number
  readonly coordinate: Extent
  readonly clothes: number
  readonly accessories: number
  readonly useMakeup: boolean
  readonly extension?: Extent & { readonly version: number | null }
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function check(condition: unknown, offset: number, message: string): asserts condition {
  if (!condition) throw new Error('Outfit at byte ' + offset + ': ' + message)
}

export function readOutfit(bytes: Uint8Array): Outfit {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  let pos = imageEnd(bytes)
  let end = bytes.length
  function take(length: number) {
    check(length >= 0 && length <= end - pos, pos, 'Invalid record length')
    const start = pos
    pos += length
    return start
  }
  function integer() {
    return view.getInt32(take(4), true)
  }
  function text() {
    const start = pos
    let size = 0
    // .NET BinaryWriter writes the UTF-8 byte count as a 7-bit encoded Int32.
    for (let shift = 0; shift <= 28; shift += 7) {
      const value = view.getUint8(take(1))
      check(shift < 28 || value <= 7, start, 'String length overflow')
      size += (value & 127) * 2 ** shift
      if (value >= 128) continue
      check(shift === 0 || value !== 0, start, 'Overlong string length')
      const at = take(size)
      try {
        return utf8.decode(bytes.subarray(at, pos))
      } catch {
        throw new Error('Invalid outfit UTF-8 at byte ' + at)
      }
    }
    throw new Error('Invalid outfit string length at byte ' + start)
  }

  check(integer() === 100, pos, 'Unsupported product')
  check(text() === outfitMarker, pos, 'Unknown outfit marker')
  const version = text()
  check(version === '0.0.0', pos, 'Unsupported outfit version')
  const offset = pos
  const name = text()
  const nameLength = pos - offset
  const length = integer()
  check(length > 0 && length <= bytes.length - pos, pos, 'Invalid coordinate length')
  const coordinate = { offset: pos, length }
  end = pos + length

  function section(partsRequired: boolean) {
    const at = take(integer())
    const reader = new PackedReader(bytes.subarray(at, pos), at)
    let version = ''
    let parts = 0
    reader.map((key) => {
      if (key === 'version') version = reader.string()
      else if (partsRequired && key === 'parts') {
        parts = reader.array()
        for (let i = 0; i < parts; i++) reader.map(() => reader.skip())
      } else reader.skip()
    })
    reader.finish()
    check(version && (!partsRequired || parts), at, 'Incomplete coordinate section')
    return parts
  }
  const clothes = section(true)
  const accessories = section(true)
  const toggle = view.getUint8(take(1))
  check(toggle <= 1, pos - 1, 'Invalid makeup flag')
  section(false)
  check(pos === end, pos, 'Trailing coordinate data')

  const result = {
    version: 'KK ' + version,
    name,
    offset,
    nameLength,
    coordinate,
    clothes,
    accessories,
    useMakeup: toggle === 1,
  }
  end = bytes.length
  if (pos === end) return result
  check(text() === 'KKEx', pos, 'Unrecognized extension')
  const first = integer()
  const extensionVersion = first === end - pos ? null : first
  check(
    extensionVersion === null || extensionVersion === 2 || extensionVersion === 3,
    pos - 4,
    'Unsupported KKEx version',
  )
  const size = extensionVersion === null ? first : integer()
  check(size === end - pos, pos, 'Invalid KKEx length')
  const reader = new PackedReader(bytes.subarray(pos), pos)
  reader.map(() => reader.skip())
  reader.finish()
  return { ...result, extension: { offset: pos, length: size, version: extensionVersion } }
}

export function renameOutfit(bytes: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
  const source = readOutfit(bytes)
  if (name === source.name) return new Uint8Array(bytes)
  const encoded = new TextEncoder().encode(name)
  check(utf8.decode(encoded) === name, source.offset, 'Name cannot round-trip through UTF-8')
  check(encoded.length <= 0x7fffffff, source.offset, 'Name is too long')
  const prefix: number[] = []
  let length = encoded.length
  while (length >= 128) {
    prefix.push((length & 127) | 128)
    length >>>= 7
  }
  prefix.push(length)
  const output = new Uint8Array(bytes.length - source.nameLength + prefix.length + encoded.length)
  output.set(bytes.subarray(0, source.offset))
  output.set(prefix, source.offset)
  output.set(encoded, source.offset + prefix.length)
  output.set(
    bytes.subarray(source.offset + source.nameLength),
    source.offset + prefix.length + encoded.length,
  )
  return output
}

/** Reparse the delivered bytes, then compare both untouched regions using their own offsets. */
export function verifyOutfit(before: Uint8Array, after: Uint8Array, name: string): void {
  const source = readOutfit(before)
  const saved = readOutfit(after)
  check(saved.name === name, saved.offset, 'Saved name differs from the requested value')
  check(source.offset === saved.offset, saved.offset, 'Moved outfit header')
  const oldEnd = source.offset + source.nameLength
  const newEnd = saved.offset + saved.nameLength
  check(before.length - oldEnd === after.length - newEnd, newEnd, 'Changed outfit payload length')
  for (let i = 0; i < source.offset; i++) {
    check(before[i] === after[i], i, 'Changed preview or header')
  }
  for (let i = newEnd; i < after.length; i++) {
    check(before[oldEnd + i - newEnd] === after[i], i, 'Changed coordinate or KKEx data')
  }
}
