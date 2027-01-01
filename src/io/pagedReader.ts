import { assertOrigin, span, type ByteSource, type Span } from './source'

const windowSize = 16384

// Variable-size records are traversed in order. Embedded images, card payloads
// and plugin data can be much larger than the field we need to edit.
export class PagedReader {
  readonly source: ByteSource
  readonly signal: AbortSignal | undefined
  private page = new Uint8Array()
  private base = 0
  private cursor: number
  private readonly end: number
  private readonly label: string

  constructor(source: ByteSource, range: Span, label: string, signal?: AbortSignal) {
    assertOrigin(source, range)
    span(source, range.offset, range.length)
    this.source = source
    this.signal = signal
    this.label = label
    this.cursor = range.offset
    this.end = range.offset + range.length
  }

  get offset() {
    return this.cursor
  }
  get remaining() {
    return this.end - this.cursor
  }

  fail(detail: string): never {
    throw new Error(this.label + ' at byte ' + this.cursor + ': ' + detail)
  }

  skip(size: number) {
    if (!Number.isSafeInteger(size) || size < 0 || size > this.remaining)
      this.fail('Invalid record size ' + size)
    this.cursor += size
  }

  protected async peek(size: number) {
    this.signal?.throwIfAborted()
    if (!Number.isSafeInteger(size) || size < 0 || size > this.remaining)
      this.fail('Truncated record')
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
}
