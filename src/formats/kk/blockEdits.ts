import { encode } from '@msgpack/msgpack'
import type { Replacement } from '../../io/patch'
import { span, type ByteSource, type Span } from '../../io/source'
import type { readCardEnvelope } from './index'

type Envelope = Awaited<ReturnType<typeof readCardEnvelope>>

export function littleEndian(value: number, width: 4 | 8) {
  const bytes = new Uint8Array(width)
  const view = new DataView(bytes.buffer)
  if (width === 4) view.setInt32(0, value, true)
  else view.setBigInt64(0, BigInt(value), true)
  return bytes
}

/** Rebase one resized block in physical order. The MessagePack directory
 * itself may grow or shrink as offsets cross integer encoding boundaries. */
export function resizeCardBlock(
  source: ByteSource,
  { data, blocks, directory }: Envelope,
  block: Envelope['blocks'][number],
  delta: number,
): Replacement[] {
  const edits: Replacement[] = []
  if (!delta) return edits
  let tableDelta = 0
  function update(at: Span, value: number) {
    const bytes = Uint8Array.from(encode(value))
    edits.push({ at, data: bytes })
    tableDelta += bytes.length - at.length
  }
  update(block.sizeField, block.length + delta)
  for (const entry of blocks) {
    if (entry.offset < block.offset + block.length) continue
    update(entry.positionField, entry.offset - data.offset + delta)
  }
  edits.push({ at: span(source, data.offset - 8, 8), data: littleEndian(data.length + delta, 8) })
  if (tableDelta)
    edits.push({
      at: span(source, directory.offset - 4, 4),
      data: littleEndian(directory.length + tableDelta, 4),
    })
  return edits
}
