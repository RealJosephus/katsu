import { assertOrigin, subspan, type Span, type ByteSource } from '../io/source'
import { readObjectLinks } from './objectLinks'
import type { FieldLayout } from './objectLinksLayout'
import type { SerializedFile } from './serialized'

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** Inspect one bounded v17 record. Nested scalar fields share the link walker's
 * alignment and bounds checks. Primitive vectors stay packed in source order. */
export async function readObjectFields(
  source: ByteSource,
  file: SerializedFile,
  pathId: bigint,
  signal?: AbortSignal,
  deferBinary?: string,
) {
  const values = new Map<string, { layout: FieldLayout; bytes: DataView }>()
  let budget = 8 * 1024 * 1024
  function fail(field: string, reason: string): never {
    throw new Error('Object ' + pathId + ' (' + field + '): ' + reason)
  }
  function check(field: string) {
    budget -= field.length
    if (budget < 0 || values.size + pending.size >= 65536)
      fail(field, 'Field index budget exceeded')
    if (values.has(field) || pending.has(field)) fail(field, 'Duplicate field')
  }
  const pending = new Map<string, { layout: FieldLayout; range: Span }>()
  const links = await readObjectLinks(
    source,
    file,
    pathId,
    signal,
    deferBinary === undefined
      ? (field, layout, bytes) => {
          check(field)
          values.set(field, { layout, bytes })
        }
      : {
          range(field, layout, range) {
            check(field)
            pending.set(field, { layout, range })
          },
        },
  )
  // Keep the normal field budget for both sides of the payload combined.
  // Never project a parent array that overlaps the skipped byte range.
  let binary: Span | undefined
  if (deferBinary !== undefined) {
    const target = pending.get(deferBinary)
    if (
      !target ||
      target.layout.node.type !== 'TypelessData' ||
      target.layout.children[1]?.stride !== 1
    )
      fail(deferBinary, 'Expected a packed binary field')
    const { range } = target
    binary = subspan(range, 4, range.length - 4)
    if (links.range.length - binary.length > 8 * 1024 * 1024)
      throw new Error('Object field budget exceeded')
    const { offset, length } = links.range
    const stop = range.offset + range.length
    const end = target.layout.aligned ? Math.ceil(stop / 4) * 4 : stop
    const head = await source.read(offset, range.offset - offset, signal)
    const tail = await source.read(end, offset + length - end, signal)
    if (head.length !== range.offset - offset || tail.length !== offset + length - end)
      fail(deferBinary, 'Incomplete field metadata')
    assertOrigin(source, links.range)
    for (const [field, item] of pending) {
      if (field === deferBinary) continue
      const start = item.range.offset
      const size = item.range.length
      if (start < end && start + size > range.offset) fail(field, 'Overlapping binary field')
      const data = start < end ? head : tail
      const bytes = new DataView(
        data.buffer,
        data.byteOffset + start - (start < end ? offset : end),
        size,
      )
      values.set(field, { layout: item.layout, bytes })
    }
    pending.clear()
  }
  const little = file.littleEndian
  function get(field: string, type: string) {
    const value = values.get(field)
    if (!value || value.layout.node.type !== type) fail(field, 'Expected ' + type)
    return value
  }
  function vector(field: string, element: string) {
    const { layout, bytes } = get(field, 'Array')
    const data = layout.children[1]!
    if (data.node.type !== element || data.stride !== 4)
      fail(field, 'Expected a packed vector of ' + element)
    return bytes
  }
  return {
    links,
    binary,
    bytes(field: string) {
      const { bytes } = get(field, 'TypelessData')
      const length = bytes.getInt32(0, little)
      if (length < 0 || length !== bytes.byteLength - 4) fail(field, 'Invalid binary data')
      return new Uint8Array(bytes.buffer, bytes.byteOffset + 4, length).slice()
    },
    binaryString(field: string) {
      const { bytes } = get(field, 'string')
      const length = bytes.getInt32(0, little)
      if (length < 0 || length > bytes.byteLength - 4 || length > 4 * 1024 * 1024)
        fail(field, 'Invalid binary string')
      return new Uint8Array(bytes.buffer, bytes.byteOffset + 4, length).slice()
    },
    text(field: string) {
      const { bytes } = get(field, 'string')
      const size = bytes.getInt32(0, little)
      if (size > 1024 * 1024) fail(field, 'Oversized string')
      return utf8.decode(new Uint8Array(bytes.buffer, bytes.byteOffset + 4, size))
    },
    count(field: string, element?: string) {
      const { layout, bytes } = get(field, 'Array')
      if (element && layout.children[1]!.node.type !== element)
        fail(field, 'Expected an array of ' + element)
      return bytes.getInt32(0, little)
    },
    int(field: string) {
      return get(field, 'int').bytes.getInt32(0, little)
    },
    uint(field: string) {
      return get(field, 'unsigned int').bytes.getUint32(0, little)
    },
    ushort(field: string) {
      return get(field, 'UInt16').bytes.getUint16(0, little)
    },
    byte(field: string) {
      return get(field, 'UInt8').bytes.getUint8(0)
    },
    flag(field: string, type: 'bool' | 'UInt8' = 'bool') {
      const n = get(field, type).bytes.getUint8(0)
      if (n > 1) fail(field, 'Invalid flag')
      return n === 1
    },
    float(field: string) {
      const n = get(field, 'float').bytes.getFloat32(0, little)
      if (!Number.isFinite(n)) fail(field, 'Non-finite float')
      return n
    },
    floats(field: string) {
      const bytes = vector(field, 'float')
      const result = new Float32Array(bytes.getInt32(0, little))
      for (let i = 0; i < result.length; i++) {
        const n = bytes.getFloat32(4 + i * 4, little)
        if (!Number.isFinite(n)) fail(field, 'Non-finite sample')
        result[i] = n
      }
      return result
    },
    words(field: string, type: 'int' | 'unsigned int' = 'unsigned int') {
      const bytes = vector(field, type)
      const result = new Uint32Array(bytes.getInt32(0, little))
      for (let i = 0; i < result.length; i++) result[i] = bytes.getUint32(4 + i * 4, little)
      return result
    },
  }
}

export type ObjectFields = Awaited<ReturnType<typeof readObjectFields>>
