import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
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
