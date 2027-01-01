import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder, createDecoders } from '../../src/assets/blocks'
import { maxWindow } from '../../src/io/source'

// Independently encoded with Python lzma.FORMAT_RAW and lz4.block (no stored size).
const plain = new TextEncoder().encode('Katsu block: data/data/data/data/data/data/data/data/data')
const lzma = Buffer.from(
  '5d000008000025984a8759278662f650fa39343fe054d51250de1d38e4be63fffee34000',
  'hex',
)
const lz4 = Buffer.from('ff034b6174737520626c6f636b3a20646174612f05000f502f64617461', 'hex')
const wasm = await readFile('src/assets/generated/blocks.wasm')
const decode = await createBlockDecoder(wasm)

it.each([1, 2, 3])('decodes raw Unity method %i and rejects incomplete or extra bytes', (kind) => {
  const packed = kind === 1 ? lzma : lz4
  for (const n of [plain.length - 1, plain.length + 1])
    expect(() => decode(kind, packed, n)).toThrow(/packed byte/)
  for (const input of [packed.subarray(0, -1), Buffer.concat([packed, Buffer.of(0)])])
    expect(() => decode(kind, input, plain.length)).toThrow(/packed byte/)
  expect(decode(kind, packed, plain.length)).toEqual(plain)
})

it('rejects invalid numbers before crossing the i32 ABI', () => {
  for (const kind of [0, -1, 4, 2.5, 2 ** 32 + 2, NaN])
    expect(() => decode(kind, lz4, plain.length)).toThrow(/method/)
  for (const size of [
    0,
    -1,
    plain.length + 0.1,
    2 ** 32 + plain.length,
    maxWindow + 1,
    Infinity,
    NaN,
  ])
    expect(() => decode(2, lz4, size)).toThrow(/unpacked block size/)
  expect(() => decode(2, new Uint8Array(), plain.length)).toThrow(/packed block size/)
})

it('reports byte positions of malformed Unity LZMA headers', () => {
  const changed = Buffer.from(lzma)
  for (let n = 1; n < 10; ++n)
    expect(() => decode(1, lzma.subarray(0, n), plain.length)).toThrow(
      'packed byte ' + n + ': Truncated',
    )
  changed[0] = 225
  expect(() => decode(1, changed, plain.length)).toThrow(/byte 0: Invalid LZMA properties/)
  changed[0] = 93
  for (const dict of [0, 4095, maxWindow + 1, 0xffffffff]) {
    changed.writeUInt32LE(dict, 1)
    expect(() => decode(1, changed, plain.length)).toThrow(/byte 1: .*dictionary/)
  }
  changed.writeUInt32LE(524288, 1)
  changed[5] = 1
  expect(() => decode(1, changed, plain.length)).toThrow(/byte 5: Invalid LZMA range header/)
  expect(decode(1, lzma, plain.length)).toEqual(plain)
})

it('preflights invalid LZ4 offsets and length extensions before allocating output', () => {
  for (const offset of [0, 2]) {
    const invalid = Uint8Array.of(0x13, 65, offset, 0, 0x50, 1, 2, 3, 4, 5)
    expect(() => decode(2, invalid, 13)).toThrow(/byte 2: Invalid LZ4 match offset/)
  }
  expect(() => decode(3, Uint8Array.of(0xf0, 255), 350)).toThrow(/byte 2: Truncated LZ4 length/)
  expect(() => decode(3, new Uint8Array(300000).fill(255), maxWindow)).toThrow(
    /Excessive LZ4 length/,
  )
  expect(decode(3, Uint8Array.of(0x10, 65), 1)).toEqual(Uint8Array.of(65))
})

it('rebuilds views on memory growth and returns independently owned results', async () => {
  const read = await createBlockDecoder(wasm)
  const previous = read(2, lz4, plain.length)
  const length = 2 * 1024 * 1024
  const extensions = Math.floor((length - 15) / 255)
  const block = new Uint8Array(extensions + 2 + length)
  block[0] = 0xf0
  block.fill(255, 1, extensions + 1)
  block[extensions + 1] = (length - 15) % 255
  const literals = block.subarray(extensions + 2)
  for (let i = 0; i < length; ++i) literals[i] = i
  const large = read(3, block, length)
  previous.fill(0)
  expect(read(1, lzma, plain.length)).toEqual(plain)
  expect(Buffer.compare(large, literals)).toBe(0)
  expect(previous.byteLength).toBe(plain.length)
})

it('refuses a module with no decoder exports', async () => {
  const empty = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)
  await expect(createBlockDecoder(empty)).rejects.toThrow('Invalid block decoder module')
})

function bc3Block(first: number, last: number) {
  const block = Buffer.alloc(16)
  block.set([first, last])
  // Selector numbers 0..7, twice. Each 24-bit group crosses a byte boundary.
  block.set([0x88, 0xc6, 0xfa, 0x88, 0xc6, 0xfa], 2)
  block.writeUInt16LE(0x001f, 8)
  block.writeUInt16LE(0xf800, 10)
  block.fill(0xe4, 12)
  return block
}

it('distinguishes all BC1 endpoint orders and crops partial blocks in both dimensions', async () => {
  const { texture } = await createDecoders(wasm)
  const packed = Buffer.from(
    '00f81f00e4e4e4e41f0000f8e4e4e4e4ffffffffffffffffe007000000000000',
    'hex',
  )
  const result = texture('bc1', packed, 7, 5)
  const red = [255, 0, 0, 255],
    blue = [0, 0, 255, 255]
  const green = [0, 255, 0, 255],
    clear = [0, 0, 0, 0]
  const row = [red, blue, [170, 0, 85, 255], [85, 0, 170, 255], blue, red, [127, 0, 127, 255]]
  const last = [clear, clear, clear, clear, green, green, green]
  expect([...result]).toEqual([row, row, row, row, last].flat(2))
  expect([...texture('bc1', packed.subarray(8, 16), 4, 1).slice(-4)]).toEqual([0, 0, 0, 0])
  for (const size of [7, 9, 16])
    expect(() => texture('bc1', packed.subarray(0, size), 1, 1)).toThrow(/texture block length/)
})

it('decodes both BC3 palettes, including selectors above bit 31 on wasm32', async () => {
  const { texture, block } = await createDecoders(wasm)
  const rgb = [
    [0, 0, 255],
    [255, 0, 0],
    [85, 0, 170],
    [170, 0, 85],
  ]
  for (const alpha of [
    [250, 5, 215, 180, 145, 110, 75, 40],
    [5, 250, 54, 103, 152, 201, 0, 255],
  ]) {
    const pixels = texture('bc3', bc3Block(alpha[0]!, alpha[1]!), 4, 4)
    expect(block(2, lz4, plain.length)).toEqual(plain)
    for (let i = 0; i < 16; ++i)
      expect([...pixels.subarray(i * 4, i * 4 + 4)]).toEqual([...rgb[i % 4]!, alpha[i % 8]])
  }
})

it('preserves BC7 RGBA order and crops the last block of each row and column', async () => {
  const { texture } = await createDecoders(wasm)
  const data = Buffer.alloc(64)
  for (let i = 0; i < 4; i++) {
    // Constant mode 6 endpoints with both low bits zero.
    let bits = 1n << 6n
    for (const [index, value] of [5 + i, 19, 65, 123].entries()) {
      bits |= (BigInt(value) * 129n) << BigInt(7 + 14 * index)
    }
    data.writeBigUInt64LE(bits, i * 16)
  }
  const pixels = texture('bc7', data, 6, 5)
  expect(pixels.byteLength).toBe(120)
  for (let i = 0; i < 30; i++) {
    const block = Number(i % 6 >= 4) + 2 * Number(i >= 24)
    expect([...pixels.subarray(i * 4, i * 4 + 4)]).toEqual([10 + block * 2, 38, 130, 246])
  }
})

it('preserves the reference mask interpolation separately from archive colors', async () => {
  const { texture } = await createDecoders(wasm)
  // The green midpoint rounds up in this endpoint order, crossing the
  // coverage threshold. The red and blue midpoints remain below it.
  const three = Uint8Array.of(0, 0, 255, 255, 228, 228, 228, 228)
  const four = Uint8Array.of(255, 255, 0, 0, 228, 228, 228, 228)
  expect([...texture('bc1', three, 4, 1, 'kkMask').slice(8)]).toEqual([
    127, 128, 127, 255, 0, 0, 0, 0,
  ])
  expect([...texture('bc1', three, 4, 1).slice(8)]).toEqual([127, 127, 127, 255, 0, 0, 0, 0])
  expect([...texture('bc1', four, 4, 1, 'kkMask').slice(8)]).toEqual([
    170, 175, 170, 255, 85, 80, 85, 255,
  ])
  const bc3 = Uint8Array.of(192, 111, 0, 0, 0, 0, 0, 0, ...three)
  expect([...texture('bc3', bc3, 4, 1, 'kkMask').slice(8)]).toEqual([
    85, 80, 85, 192, 170, 175, 170, 192,
  ])
  expect([...texture('bc3', bc3, 4, 1).slice(8)]).toEqual([85, 85, 85, 192, 170, 170, 170, 192])
})

it('matches BC3 mask opacity without changing ordinary archive expansion', async () => {
  const { texture } = await createDecoders(wasm)
  for (const [a, b, values] of [
    [249, 102, [249, 102, 228, 208, 185, 166, 143, 123]],
    [28, 237, [28, 237, 67, 107, 158, 198, 0, 255]],
  ] as const) {
    const bytes = bc3Block(a, b)
    const alpha = (sampling?: 'kkMask') =>
      [...texture('bc3', bytes, 4, 4, sampling)].filter((_, i) => i % 4 === 3)
    expect(alpha('kkMask')).toEqual([...values, ...values])
    const n = a > b ? 7 : 5
    const archive = [
      a,
      b,
      ...Array.from({ length: n - 1 }, (_, i) => Math.floor(((n - 1 - i) * a + (i + 1) * b) / n)),
      ...(n === 5 ? [0, 255] : []),
    ]
    expect(alpha()).toEqual([...archive, ...archive])
  }
})

it('bounds texture dimensions and requires an exact compressed payload before decoding', async () => {
  const { texture } = await createDecoders(wasm)
  const data = bc3Block(1, 2)
  for (const n of [0, -1, 1.1, NaN, Infinity, 2 ** 32 + 4, maxWindow / 4 + 1]) {
    expect(() => texture('bc3', data, n, 1)).toThrow(/dimensions/)
    expect(() => texture('bc7', data, 1, n)).toThrow(/dimensions/)
  }
  for (const length of [15, 17, 32])
    expect(() => texture('bc7', new Uint8Array(length), 4, 4)).toThrow(/texture block length/)
  expect(texture('bc3', data, 1, 1)).toEqual(Uint8Array.of(0, 0, 255, 1))
})
