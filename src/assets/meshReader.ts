import { maxWindow, type Span } from '../io/source'

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** A single selected object. Retain offsets, not copies of its raw arrays. */
export class MeshReader {
  private readonly bytes: Uint8Array
  private readonly view: DataView
  private readonly range: Span
  private readonly pathId: bigint
  private cursor = 0

  constructor(bytes: Uint8Array, range: Span, pathId: bigint) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.range = range
    this.pathId = pathId
  }

  fail(reason: string, offset = this.cursor): never {
    throw new Error(
      'Mesh ' + this.pathId + ' at byte ' + (this.range.offset + offset) + ': ' + reason,
    )
  }

  take(length: number) {
    if (length < 0 || length > this.bytes.length - this.cursor) this.fail('Truncated field')
    const at = this.cursor
    this.cursor += length
    return at
  }

  align() {
    this.take((4 - (this.cursor % 4)) % 4)
  }

  byte(at = this.take(1)) {
    return this.view.getUint8(at)
  }

  bool() {
    const value = this.byte()
    if (value > 1) this.fail('Invalid boolean', this.cursor - 1)
    return value !== 0
  }

  int(at = this.take(4)) {
    return this.view.getInt32(at, true)
  }

  uint(at = this.take(4)) {
    return this.view.getUint32(at, true)
  }

  index(at: number) {
    return this.view.getUint16(at, true)
  }

  half(at: number) {
    const bits = this.view.getUint16(at, true)
    const exponent = (bits >>> 10) & 31
    if (exponent === 31) this.fail('Non-finite component', at)
    const fraction = bits & 1023
    const magnitude = exponent ? (1024 + fraction) * 2 ** (exponent - 25) : fraction * 2 ** -24
    return bits & 0x8000 ? -magnitude : magnitude
  }

  float(at = this.take(4)) {
    const value = this.view.getFloat32(at, true)
    if (!Number.isFinite(value)) this.fail('Non-finite component', at)
    return value
  }

  count(label: string, stride: number, limit = 65536) {
    const n = this.int()
    if (n < 0 || n > limit || n * stride > this.bytes.length - this.cursor)
      this.fail('Invalid or excessive ' + label + ' count', this.cursor - 4)
    return n
  }

  table(label: string, stride: number, limit?: number) {
    const count = this.count(label, stride, limit)
    return { count, offset: this.take(count * stride) }
  }

  blob(label: string) {
    const table = this.table(label, 1, maxWindow)
    this.align()
    return table
  }

  string() {
    const { offset, count } = this.table('name byte', 1)
    this.align()
    try {
      return decoder.decode(this.bytes.subarray(offset, offset + count))
    } catch {
      return this.fail('Invalid UTF-8 name', offset)
    }
  }

  bounds() {
    const center = [this.float(), this.float(), this.float()] as const
    const extent = [this.float(), this.float(), this.float()] as const
    if (extent.some((v) => v < 0)) this.fail('Negative bounding box extent', this.cursor - 12)
    return { center, extent }
  }

  finish() {
    if (this.cursor !== this.bytes.length) this.fail('Unexpected trailing Mesh bytes')
  }
}

export async function checkpoint(signal: AbortSignal) {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  signal.throwIfAborted()
}
