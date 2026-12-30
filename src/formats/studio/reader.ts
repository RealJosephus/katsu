import {
  assertOrigin,
  byteLength,
  byteSource,
  span,
  subspan,
  type ByteSource,
  type Span,
} from '../../io/source'
import type { StudioVector } from './index'

const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const windowSize = 16384

// Variable-size records are traversed in order. Embedded images, card payloads
// and plugin data can be much larger than the field we need to edit.
export class SceneReader {
  readonly source: ByteSource
  readonly signal: AbortSignal | undefined
  private page = new Uint8Array()
  private base = 0
  private cursor: number
  private highestKey = -1
  private readonly onKey: ((key: number) => void) | undefined

  constructor(
    source: ByteSource,
    start: number,
    signal?: AbortSignal,
    onKey?: (key: number) => void,
  ) {
    this.source = source
    this.signal = signal
    this.cursor = start
    this.onKey = onKey
  }

  /** Bound all page reads, including read-ahead, to this record. Offsets start at zero. */
  static within(source: ByteSource, record: Span, signal?: AbortSignal) {
    assertOrigin(source, record)
    const window = byteSource({ ...record, size: record.length }, async (range, signal) => {
      const at = subspan(record, range.offset, range.length)
      return { origin: range, bytes: await source.read(at.offset, at.length, signal) }
    })
    return new SceneReader(window, 0, signal)
  }

  get offset() {
    return this.cursor
  }
  get remaining() {
    return this.source.size - this.cursor
  }
  get nextKey() {
    return this.highestKey + 1
  }

  fail(detail: string): never {
    throw new Error('Studio at byte ' + this.cursor + ': ' + detail)
  }

  skip(size: number) {
    if (!Number.isSafeInteger(size) || size < 0 || size > this.remaining)
      this.fail('Invalid record size ' + size)
    this.cursor += size
  }

  private async peek(size: number) {
    this.signal?.throwIfAborted()
    if (size > this.remaining) this.fail('Truncated record')
    if (this.cursor + size > this.base + this.page.length) {
      this.page = await this.source.read(
        this.cursor,
        Math.min(this.remaining, Math.max(size, windowSize)),
        this.signal,
      )
      this.base = this.cursor
    }
    return new DataView(this.page.buffer, this.page.byteOffset + this.cursor - this.base, size)
  }

  async take(size: number) {
    const data = await this.peek(size)
    this.skip(size)
    return data
  }

  async int() {
    return (await this.take(4)).getInt32(0, true)
  }

  // Hidden control targets share the key space with visible scene objects.
  async key() {
    const value = await this.int()
    this.onKey?.(value)
    this.highestKey = Math.max(this.highestKey, value)
    return value
  }

  async target() {
    await this.key()
    this.skip(36)
  }

  async coordinates(): Promise<StudioVector> {
    return [await this.float(), await this.float(), await this.float()]
  }

  async savedTarget() {
    return {
      key: await this.key(),
      position: await this.coordinates(),
      rotation: await this.coordinates(),
      scale: await this.coordinates(),
    }
  }

  async float() {
    const n = (await this.peek(4)).getFloat32(0, true)
    if (!Number.isFinite(n)) this.fail('Invalid floating point value')
    this.skip(4)
    return n
  }

  async flags(count = 1) {
    const bytes = await this.peek(count)
    for (let i = 0; i < count; i++) {
      if (bytes.getUint8(i) > 1) this.fail('Invalid flag')
      this.skip(1)
    }
    return bytes.getUint8(0) === 1
  }

  async count(minimumBytes: number) {
    const count = await this.int()
    if (count < 0 || byteLength(count, minimumBytes) > this.remaining)
      this.fail('Invalid record count ' + count)
    return count
  }

  async records(stride: number) {
    this.skip(byteLength(await this.count(stride), stride))
  }

  async string(limit = 1024 * 1024) {
    let length = 0
    for (let shift = 0; shift <= 28; shift += 7) {
      const byte = (await this.peek(1)).getUint8(0)
      this.skip(1)
      length += (byte & 127) * 2 ** shift
      if (length > limit) this.fail('String length exceeds ' + limit)
      if (byte < 128) {
        if (shift && !byte) this.fail('Non-canonical length prefix')
        if (!length) return ''
        const data = await this.peek(length)
        this.skip(length)
        return text.decode(data)
      }
    }
    return this.fail('Invalid string length')
  }

  async vector(): Promise<object>
  async vector(allowEmpty: boolean): Promise<object | undefined>
  async vector(allowEmpty = false) {
    const value = await this.string(4096)
    if (!value && allowEmpty) return
    const components: unknown = JSON.parse(value)
    if (!components || typeof components !== 'object' || Array.isArray(components))
      this.fail('Invalid vector')
    return components
  }

  async hasExtension() {
    if (this.remaining < 5) return false
    const prefix = await this.peek(5)
    return prefix.getUint8(0) === 4 && prefix.getUint32(1) === 0x4b4b4578
  }

  // This method is called only at a known card or scene boundary.
  async extension(version: number) {
    if (!(await this.hasExtension())) this.fail('Unknown data after the scene')
    this.skip(5)
    if ((await this.int()) !== version) this.fail('Unsupported KKEx version')
    const size = await this.int()
    if (size <= 0) this.fail('Invalid KKEx size')
    const payload = span(this.source, this.cursor, size)
    this.skip(size)
    return payload
  }
}
