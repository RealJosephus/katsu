import { PackedReader } from '../formats/kk/pack'
import { maxTimelineBytes, readTimeline, verifyTimeline, writeTimeline } from './index'

export const maxTimelinePluginBytes = 32 * 1024 * 1024

function locate(record: Uint8Array) {
  if (record.length > maxTimelinePluginBytes) throw new RangeError('Oversized Timeline plugin')
  const reader = new PackedReader(record, 0)
  if (reader.array() !== 2) throw new Error('Expected a Timeline plugin pair')
  const version = reader.natural()
  if (version !== 0) throw new Error('Unsupported Timeline plugin version ' + version)
  let fields = 0
  let header = -1
  let offset = 0
  let length = 0
  reader.map((key) => {
    if (++fields > 4096) throw new Error('Too many Timeline plugin fields')
    if (key !== 'sceneInfo') {
      reader.skip()
      return
    }
    header = reader.offset
    const tag = record[header]!
    if (tag >= 0xa0 && tag <= 0xbf) offset = header + 1
    else if (tag >= 0xd9 && tag <= 0xdb) offset = header + 1 + (1 << (tag - 0xd9))
    else throw new Error('Expected a sceneInfo string')
    reader.skip()
    length = reader.offset - offset
    if (length > maxTimelineBytes) throw new RangeError('Oversized sceneInfo XML')
  })
  reader.finish()
  if (header < 0) throw new Error('Missing sceneInfo')
  return { version, header, offset, length, xml: record.subarray(offset, offset + length) }
}

/** Input is just the encoded "timeline" map value. Offsets are relative to its first byte. */
export function readTimelinePlugin(record: Uint8Array) {
  const part = locate(record)
  const xml = new Uint8Array(part.xml)
  return {
    version: part.version,
    offset: part.offset,
    length: part.length,
    xml,
    timeline: readTimeline(xml),
  }
}

function headerLength(size: number) {
  return size < 32 ? 1 : size < 256 ? 2 : size < 65536 ? 3 : 5
}

/** Preserve the source length encoding unless a wider representation is required. */
export function writeTimelinePlugin(
  record: Uint8Array,
  values: ReadonlyMap<string, number>,
): Uint8Array<ArrayBuffer> {
  const part = locate(record)
  const xml = writeTimeline(part.xml, values)
  const width = Math.max(part.offset - part.header, headerLength(xml.length))
  const rest = record.subarray(part.offset + part.length)
  const offset = part.header + width
  const size = offset + xml.length + rest.length
  if (size > maxTimelinePluginBytes) throw new RangeError('Oversized Timeline plugin')
  const result = new Uint8Array(size)
  result.set(record.subarray(0, part.header))
  const view = new DataView(result.buffer, part.header, width)
  if (width === 1) view.setUint8(0, 0xa0 | xml.length)
  else if (width === 2) {
    view.setUint8(0, 0xd9)
    view.setUint8(1, xml.length)
  } else if (width === 3) {
    view.setUint8(0, 0xda)
    view.setUint16(1, xml.length)
  } else {
    view.setUint8(0, 0xdb)
    view.setUint32(1, xml.length)
  }
  result.set(xml, offset)
  result.set(rest, offset + xml.length)
  return result
}

function sameBytes(before: Uint8Array, after: Uint8Array) {
  if (before.length !== after.length || before.some((byte, i) => byte !== after[i])) {
    throw new Error('Unexpected change outside sceneInfo')
  }
}

export function verifyTimelinePlugin(
  before: Uint8Array,
  after: Uint8Array,
  values: ReadonlyMap<string, number>,
): void {
  const source = locate(before)
  const output = locate(after)
  sameBytes(before.subarray(0, source.header), after.subarray(0, output.header))
  const width = Math.max(source.offset - source.header, headerLength(output.length))
  if (output.offset - output.header !== width)
    throw new Error('Unexpected sceneInfo length encoding')
  verifyTimeline(source.xml, output.xml, values)
  sameBytes(
    before.subarray(source.offset + source.length),
    after.subarray(output.offset + output.length),
  )
}
