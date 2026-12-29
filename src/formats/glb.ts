export type RecordValue = Record<string, unknown>

export function check(value: unknown, detail: string): asserts value {
  if (!value) throw new Error('glTF: ' + detail)
}

export function record(value: unknown, path: string): RecordValue {
  check(
    value && typeof value === 'object' && !Array.isArray(value),
    'Expected an object at ' + path,
  )
  return value as RecordValue
}

export function table(value: unknown, path: string): RecordValue[] {
  check(Array.isArray(value) && value.length, 'Expected a non-empty array at ' + path)
  for (const [i, row] of value.entries()) record(row, path + '[' + i + ']')
  return value as RecordValue[]
}

export function uint(value: unknown, path: string): number {
  check(
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff,
    'Invalid unsigned integer at ' + path,
  )
  return value
}

export interface Glb {
  json: string
  root: RecordValue
  binary: Uint8Array
  binaryOffset: number
  tail: Uint8Array
}

const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942
const MAGIC = 0x46546c67

export function parseGlb(bytes: Uint8Array): Glb {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  check(bytes.length >= 12 && view.getUint32(0, true) === MAGIC, 'Invalid GLB header at 0')
  check(view.getUint32(4, true) === 2, 'Expected GLB version 2 at 4')
  check(view.getUint32(8, true) === bytes.length, 'GLB length mismatch at 8')

  let offset = 12
  function chunk(expected?: number) {
    check(offset + 8 <= bytes.length, 'Truncated chunk header at ' + offset)
    const length = view.getUint32(offset, true)
    const kind = view.getUint32(offset + 4, true)
    check(
      length % 4 === 0 && offset + 8 + length <= bytes.length,
      'Invalid chunk size at ' + offset,
    )
    check(
      expected === undefined ? kind !== JSON_CHUNK && kind !== BIN_CHUNK : kind === expected,
      'Unexpected chunk at ' + offset,
    )
    offset += 8 + length
    return bytes.subarray(offset - length, offset)
  }

  const text = chunk(JSON_CHUNK)
  const binary = chunk(BIN_CHUNK)
  const binaryOffset = offset - binary.length
  const tail = bytes.subarray(offset)
  while (offset < bytes.length) chunk()

  const json = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(text)
  const root = record(JSON.parse(json), 'root')
  check(record(root.asset, 'asset').version === '2.0', 'Expected glTF 2.0')
  const [buffer] = table(root.buffers, 'buffers')
  check(buffer && buffer.uri === undefined, 'Expected embedded buffer 0')
  const length = uint(buffer.byteLength, 'buffers[0].byteLength')
  check(length && length <= binary.length && binary.length - length < 4, 'Invalid BIN buffer size')
  check(
    binary.subarray(length).every((byte) => byte === 0),
    'Non-zero BIN padding',
  )
  return { json, root, binary, binaryOffset, tail }
}

export function packGlb(json: string, binary: Uint8Array, tail: Uint8Array = new Uint8Array()) {
  const text = new TextEncoder().encode(json)
  const jsonLength = Math.ceil(text.length / 4) * 4
  const binLength = Math.ceil(binary.length / 4) * 4
  const size = uint(28 + jsonLength + binLength + tail.length, 'GLB length')
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, MAGIC, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, size, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, JSON_CHUNK, true)
  bytes.set(text, 20)
  bytes.fill(0x20, 20 + text.length, 20 + jsonLength)
  view.setUint32(20 + jsonLength, binLength, true)
  view.setUint32(24 + jsonLength, BIN_CHUNK, true)
  bytes.set(binary, 28 + jsonLength)
  bytes.set(tail, 28 + jsonLength + binLength)
  return bytes
}
