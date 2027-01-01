import { encode } from '@msgpack/msgpack'
import type { Replacement } from '../../io/patch'
import { span, type ByteSource, type Span } from '../../io/source'
import { readCardEnvelope, readGarmentControls, trailingExtension } from './index'
import { isGarmentPattern } from './garmentPatterns'
import { pngEnd } from './png'

function packed(value: number) {
  return Uint8Array.from(encode(value))
}

function binaryHeader(length: number) {
  if (length <= 0xff) return Uint8Array.of(0xc4, length)
  if (length <= 0xffff) return Uint8Array.of(0xc5, length >>> 8, length)
  const bytes = new Uint8Array(5)
  bytes[0] = 0xc6
  new DataView(bytes.buffer).setUint32(1, length)
  return bytes
}

function littleEndian(value: number, width: 4 | 8) {
  const bytes = new Uint8Array(width)
  const view = new DataView(bytes.buffer)
  if (width === 4) view.setInt32(0, value, true)
  else view.setBigInt64(0, BigInt(value), true)
  return bytes
}

/** Plan in source coordinates. Each changed width propagates through the
 * clothing record, its enclosing binary, then the block table. All gaps,
 * unknown keys, accessory data and trailing extensions remain source slices. */
export async function garmentPatternEdits(
  source: ByteSource,
  values: ReadonlyMap<string, number>,
  signal?: AbortSignal,
): Promise<Replacement[]> {
  const pending = new Map(values)
  if (!pending.size) return []
  const start = await pngEnd(source, signal)
  const { edition, data, blocks, directory } = await readCardEnvelope(source, start, signal)
  if (edition !== 'KK' && edition !== 'KK SP') throw new Error('Unsupported garment card')
  const block = blocks.find((entry) => entry.name === 'Coordinate')!
  const end = data.offset + data.length
  const trailing = await trailingExtension(source, span(source, end, source.size - end), signal)
  const controls = await readGarmentControls(source, blocks, trailing, signal)
  if (!controls) throw new Error('Unsupported garment layout')

  const edits: Replacement[] = []
  function replace(at: Span, bytes: Uint8Array<ArrayBuffer>) {
    edits.push({ at, data: bytes })
    return bytes.length - at.length
  }

  let blockDelta = 0
  for (const outfit of controls.outfits) {
    let delta = 0
    for (const field of outfit.patterns) {
      if (!pending.has(field.id)) continue
      const next = pending.get(field.id)!
      pending.delete(field.id)
      if (!isGarmentPattern(next)) throw new RangeError('Unsupported garment pattern ID')
      if (next === field.value) continue
      const at = span(source, field.offset, field.value < 128 ? 1 : 2)
      delta += replace(at, packed(next))
    }
    if (!delta) continue
    replace(span(source, outfit.offset, 4), littleEndian(outfit.clothes + delta, 4))
    const header = span(source, outfit.header, outfit.offset - outfit.header)
    blockDelta += delta + replace(header, binaryHeader(outfit.length + delta))
  }
  if (pending.size) throw new Error('Unknown garment pattern field')
  if (!blockDelta) return edits

  let tableDelta = replace(block.sizeField, packed(block.length + blockDelta))
  for (const entry of blocks) {
    if (entry.offset < block.offset + block.length) continue
    const position = entry.offset - data.offset + blockDelta
    tableDelta += replace(entry.positionField, packed(position))
  }
  replace(span(source, data.offset - 8, 8), littleEndian(data.length + blockDelta, 8))
  if (tableDelta)
    replace(span(source, directory.offset - 4, 4), littleEndian(directory.length + tableDelta, 4))
  return edits
}
