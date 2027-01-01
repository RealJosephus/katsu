const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

// Walk MessagePack in place. A decoded number alone loses its encoding and source offset.
export class PackedReader {
  private readonly view: DataView
  private readonly base: number
  private position = 0

  constructor(bytes: Uint8Array, offset: number) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.base = offset
  }

  get offset() {
    return this.base + this.position
  }

  fail(detail: string): never {
    throw new Error('Card at byte ' + this.offset + ': ' + detail)
  }

  private take(size: number) {
    const start = this.position
    if (size > this.view.byteLength - start) this.fail('Truncated MessagePack data')
    this.position += size
    return start
  }

  private byte() {
    return this.view.getUint8(this.take(1))
  }

  peekTag() {
    if (this.position === this.view.byteLength) this.fail('Truncated MessagePack data')
    return this.view.getUint8(this.position)
  }

  private unsigned(width: number) {
    const start = this.take(width)
    switch (width) {
      case 1:
        return this.view.getUint8(start)
      case 2:
        return this.view.getUint16(start)
      case 4:
        return this.view.getUint32(start)
      case 8:
        return Number(this.view.getBigUint64(start))
      default:
        return this.fail('Invalid integer width')
    }
  }

  natural() {
    const tag = this.byte()
    if (tag < 0x80) return tag
    if (tag < 0xcc || tag > 0xd3) this.fail('Expected a non-negative integer')
    const width = 1 << (tag & 3)
    const value = this.unsigned(width)
    if (!Number.isSafeInteger(value) || (tag >= 0xd0 && value >= 2 ** (width * 8 - 1))) {
      this.fail('Invalid block extent')
    }
    return value
  }

  /** Slot IDs are signed Int32 values, including negative accessory sentinels. */
  int32() {
    const tag = this.peekTag()
    if (tag >= 0xe0) return this.byte() - 0x100
    if (tag >= 0xd0 && tag <= 0xd3) {
      this.byte()
      if (tag === 0xd0) return this.view.getInt8(this.take(1))
      if (tag === 0xd1) return this.view.getInt16(this.take(2))
      if (tag === 0xd2) return this.view.getInt32(this.take(4))
      const value = this.view.getBigInt64(this.take(8))
      if (value < -0x80000000n || value > 0x7fffffffn) this.fail('Int32 overflow')
      return Number(value)
    }
    const value = this.natural()
    if (value > 0x7fffffff) this.fail('Int32 overflow')
    return value
  }

  string() {
    const tag = this.byte()
    let length: number
    if (tag >= 0xa0 && tag <= 0xbf) length = tag & 31
    else if (tag >= 0xd9 && tag <= 0xdb) length = this.unsigned(1 << (tag - 0xd9))
    else return this.fail('Expected a string')
    const position = this.take(length)
    try {
      return utf8.decode(new Uint8Array(this.view.buffer, this.view.byteOffset + position, length))
    } catch {
      return this.fail('Invalid UTF-8 string')
    }
  }

  binary() {
    const tag = this.byte()
    if (tag < 0xc4 || tag > 0xc6) this.fail('Expected a binary record')
    const length = this.unsigned(1 << (tag - 0xc4))
    const start = this.take(length)
    return new Uint8Array(this.view.buffer, this.view.byteOffset + start, length)
  }

  private count(tag: number, map: boolean) {
    let count: number
    if (tag >> 4 === (map ? 8 : 9)) count = tag & 15
    else if (tag === (map ? 0xde : 0xdc)) count = this.unsigned(2)
    else if (tag === (map ? 0xdf : 0xdd)) count = this.unsigned(4)
    else return this.fail(map ? 'Expected a map' : 'Expected an array')
    if (count * (map ? 2 : 1) > this.view.byteLength - this.position) {
      this.fail('Invalid collection length')
    }
    return count
  }

  array() {
    return this.count(this.byte(), false)
  }

  map(visit: (key: string) => void) {
    this.visitMap(() => this.string(), visit)
  }

  naturalMap(visit: (key: number) => void) {
    this.visitMap(() => this.natural(), visit)
  }

  private visitMap<T>(read: () => T, visit: (key: T) => void) {
    const count = this.count(this.byte(), true)
    const keys = new Set<T>()
    for (let i = 0; i < count; i++) {
      const key = read()
      if (keys.has(key)) this.fail('Duplicate map key')
      keys.add(key)
      visit(key)
    }
  }

  float() {
    if (this.byte() !== 0xca) this.fail('Expected a float32 value')
    const value = this.view.getFloat32(this.take(4))
    if (!Number.isFinite(value)) this.fail('Expected a finite float32 value')
    return value
  }

  boolean() {
    const tag = this.byte()
    if (tag !== 0xc2 && tag !== 0xc3) this.fail('Expected a boolean')
    return tag === 0xc3
  }

  // Skip unknown values by their encoded lengths. Never search embedded strings or binary data.
  skip(depth = 0): void {
    if (depth > 64) this.fail('MessagePack nesting limit exceeded')
    const tag = this.byte()
    if (tag < 0x80 || tag >= 0xe0 || tag === 0xc0 || tag === 0xc2 || tag === 0xc3) return
    if (tag === 0xc1) this.fail('Reserved MessagePack tag')
    if (tag < 0xa0 || tag >= 0xdc) {
      const map = tag < 0x90 || tag >= 0xde
      const children = this.count(tag, map) * (map ? 2 : 1)
      for (let i = 0; i < children; i++) this.skip(depth + 1)
    } else if (tag < 0xc0) {
      this.take(tag & 31)
    } else if (tag <= 0xc9) {
      const extension = tag >= 0xc7
      const length = this.unsigned(1 << (tag - (extension ? 0xc7 : 0xc4)))
      this.take(length + (extension ? 1 : 0))
    } else if (tag <= 0xd3) {
      this.take(1 << (tag & 3))
    } else if (tag <= 0xd8) {
      this.take(1 + (1 << (tag - 0xd4)))
    } else {
      this.take(this.unsigned(1 << (tag - 0xd9)))
    }
  }

  finish() {
    if (this.position !== this.view.byteLength) this.fail('Unused bytes after MessagePack record')
  }
}
