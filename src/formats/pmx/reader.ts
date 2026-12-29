const kinds = ['vertex', 'texture', 'material', 'bone', 'morph', 'rigid'] as const
export type IndexKind = (typeof kinds)[number]
type Width = 1 | 2 | 4

export interface PmxText {
  readonly value: string
  /** Offset of the four-byte length field, relative to the PMX file. */
  readonly offset: number
  /** Byte length of the encoded text, excluding its count. */
  readonly length: number
}

/** A checked cursor over one original PMX file, with offsets in file coordinates. */
export class PmxReader {
  readonly version: '2.0' | '2.1'
  readonly encoding: 'utf-8' | 'utf-16le'
  readonly extraUV: number
  readonly widths: Readonly<Record<IndexKind, Width>>
  /** Opaque settings after the eight defined by PMX 2.0 and 2.1. */
  readonly extraGlobals: Uint8Array
  private readonly data: DataView
  private readonly decoder: TextDecoder
  private cursor = 0
  private textBytes = 0

  constructor(bytes: Uint8Array) {
    this.data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.check(this.i32() === 0x20584d50, 'Invalid PMX signature')
    const version = this.f32()
    this.check(version === 2 || version === Math.fround(2.1), 'Unsupported PMX version ' + version)
    this.version = version === 2 ? '2.0' : '2.1'
    const globals = this.u8()
    this.check(globals >= 8, 'Expected at least eight global settings')
    const encoding = this.u8()
    this.check(encoding <= 1, 'Invalid text encoding')
    this.encoding = encoding ? 'utf-8' : 'utf-16le'
    this.decoder = new TextDecoder(this.encoding, { fatal: true, ignoreBOM: true })
    this.extraUV = this.u8()
    this.check(this.extraUV <= 4, 'Invalid extra UV count')
    const widths = {} as Record<IndexKind, Width>
    for (const kind of kinds) {
      const width = this.u8()
      if (width !== 1 && width !== 2 && width !== 4)
        this.fail('Invalid ' + kind + ' index width ' + width)
      widths[kind] = width
    }
    this.widths = Object.freeze(widths)
    const start = this.take(globals - 8)
    this.extraGlobals = Uint8Array.from(bytes.subarray(start, this.cursor))
  }

  get offset() {
    return this.cursor
  }

  get remaining() {
    return this.data.byteLength - this.cursor
  }

  fail(detail: string): never {
    throw new Error('PMX at byte ' + this.cursor + ': ' + detail)
  }

  check(condition: unknown, detail: string): void {
    if (!condition) this.fail(detail)
  }

  private take(length: number) {
    const at = this.cursor
    if (length > this.remaining) this.fail('Truncated input, expected ' + length + ' bytes')
    this.cursor += length
    return at
  }

  u8() {
    return this.data.getUint8(this.take(1))
  }

  u16() {
    return this.data.getUint16(this.take(2), true)
  }

  i32() {
    return this.data.getInt32(this.take(4), true)
  }

  f32() {
    const value = this.data.getFloat32(this.take(4), true)
    if (!Number.isFinite(value)) this.fail('Non-finite float starting at byte ' + (this.cursor - 4))
    return value
  }

  vec(n: number): number[] {
    this.check(
      Number.isSafeInteger(n) && n >= 0 && n <= Math.min(1_000_000, this.remaining / 4),
      'Invalid vector size ' + n,
    )
    return Array.from({ length: n }, () => this.f32())
  }

  index(kind: IndexKind): number {
    const width = this.widths[kind]
    if (typeof width !== 'number') this.fail('Unknown index kind')
    const at = this.take(width)
    if (kind === 'vertex') {
      if (width === 1) return this.data.getUint8(at)
      if (width === 2) return this.data.getUint16(at, true)
      return this.data.getUint32(at, true)
    }
    if (width === 1) return this.data.getInt8(at)
    if (width === 2) return this.data.getInt16(at, true)
    return this.data.getInt32(at, true)
  }

  count(label: string, minBytes: number, limit = 1_000_000): number {
    const value = this.i32()
    if (
      value < 0 ||
      value > limit ||
      !Number.isSafeInteger(limit) ||
      !Number.isSafeInteger(minBytes) ||
      minBytes < 1 ||
      value > Math.floor(this.remaining / minBytes)
    )
      this.fail('Invalid or excessive ' + label + ' count ' + value)
    return value
  }

  text(): PmxText {
    const offset = this.cursor
    const length = this.count('text byte', 1, 16 * 1024 * 1024)
    if (this.encoding === 'utf-16le' && length % 2) this.fail('Odd UTF-16LE byte length')
    this.textBytes += length
    if (this.textBytes > 64 * 1024 * 1024) this.fail('Text budget exceeded')
    const start = this.take(length)
    const raw = new Uint8Array(this.data.buffer, this.data.byteOffset + start, length)
    try {
      return { value: this.decoder.decode(raw), offset, length }
    } catch {
      return this.fail('Invalid ' + this.encoding + ' text starting at byte ' + start)
    }
  }
}
