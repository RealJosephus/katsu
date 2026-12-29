import { readFile } from 'node:fs/promises'
import { beforeAll, expect, test } from 'vitest'
import { createBlockDecoder, type BlockDecoder } from '../../src/assets/blocks'
import { readUnityDirectory, unityFile, unityFileOrigin } from '../../src/assets/unity'
import {
  assertOrigin,
  byteSource,
  maxWindow,
  memorySource,
  type ByteSource,
} from '../../src/io/source'

let decode: BlockDecoder
beforeAll(async () => {
  decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
})

const utf8 = (text: string) => new TextEncoder().encode(text)
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const join = (...parts: Uint8Array[]) => {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let cursor = 0
  for (const part of parts) {
    result.set(part, cursor)
    cursor += part.length
  }
  return result
}
function big(n: number, width = 4) {
  const b = new Uint8Array(width)
  const v = new DataView(b.buffer)
  if (width === 8) v.setBigUint64(0, BigInt(n))
  else if (width === 4) v.setUint32(0, n)
  else v.setUint16(0, n)
  return b
}
const named = (s: string) => utf8(s + '\0')
const pad = (size: number) => new Uint8Array((16 - (size % 16)) % 16)

// Original fixture. Two LZ4 literal runs and raw LZMA1 for "alpha-beta-alpha"
// with lc=3, lp=0, pb=2 and a 4 KiB dictionary.
const blocks = [
  { size: 2, flags: 0x40, packed: utf8('ab') },
  { size: 2, flags: 2, packed: Uint8Array.of(0x20, 99, 100) },
  { size: 2, flags: 3, packed: Uint8Array.of(0x20, 101, 102) },
  { size: 2, flags: 0, packed: utf8('gh') },
  {
    size: 16,
    flags: 0x41,
    packed: Uint8Array.of(
      93,
      0,
      16,
      0,
      0,
      0,
      48,
      155,
      10,
      103,
      36,
      143,
      69,
      193,
      109,
      67,
      152,
      148,
      13,
      91,
      128,
      139,
      255,
      255,
      241,
      212,
      64,
      0,
    ),
  },
]
const files = [
  { offset: 1, size: 6, flags: 4, path: 'same' },
  { offset: 7, size: 1, flags: 0, path: 'same' },
  { offset: 8, size: 16, flags: 0, path: 'tail.resS' },
  { offset: 24, size: 0, flags: 0, path: 'empty' },
]

function fixture(format = 6, end = false, padded = false, tableKind = 0, engine = '2022.3.0f1') {
  const prefix = join(named('UnityFS'), big(format), named('5.x.x'), named(engine))
  const raw = join(
    new Uint8Array(16),
    big(blocks.length),
    ...blocks.map((b) => join(big(b.size), big(b.packed.length), big(b.flags, 2))),
    big(files.length),
    ...files.map((f) => join(big(f.offset, 8), big(f.size, 8), big(f.flags), named(f.path))),
  )
  const table = tableKind ? join(Uint8Array.of(0xf0, raw.length - 15), raw) : raw
  const payload = join(...blocks.map((b) => b.packed))
  const flags = 0x40 | (end ? 0x80 : 0) | (padded ? 0x200 : 0) | tableKind
  const header = join(prefix, big(0, 8), big(table.length), big(raw.length), big(flags))
  const alignHeader = format >= 7 || engine === '2019.4.15f1'
  const first = join(header, alignHeader ? pad(header.length) : new Uint8Array())
  const pre = end ? first : join(first, table)
  const body = join(pre, padded ? pad(pre.length) : new Uint8Array())
  const bytes = end ? join(body, payload, table) : join(body, payload)
  const tableAt = end ? body.length + payload.length : first.length
  const data = new DataView(bytes.buffer)
  data.setBigUint64(prefix.length, BigInt(bytes.length))
  return { bytes, data, fields: prefix.length, tableAt, bodyAt: body.length }
}

test.each([
  [6, false, false, 0, '5.6.2f1'],
  [6, true, false, 2, '5.6.2f1'],
  [6, false, false, 3, '2019.4.15f1'],
  [7, false, true, 0, '2020.3.34f1'],
  [7, true, true, 2, '2021.3.2f1'],
  [8, false, true, 3, '2022.3.0f1'],
] as const)(
  'UnityFS %i tail=%s padded=%s table=%i engine=%s',
  async (format, end, padded, kind, engine) => {
    const { bytes, tableAt, bodyAt } = fixture(format, end, padded, kind, engine)
    const source = memorySource(bytes)
    const directory = await readUnityDirectory(source, decode)
    expect(directory).toMatchObject({
      format,
      tableAtEnd: end,
      tableKind: kind,
      engineVersion: engine,
      playerVersion: '5.x.x',
      logicalSize: 24,
    })
    expect(directory.table.offset).toBe(tableAt)
    expect(directory.blocks[0]!.packed.offset).toBe(bodyAt)
    expect(directory.blocks.map((b) => b.kind)).toEqual([0, 2, 3, 0, 1])
    expect(directory.files).toEqual(files.map((file, ordinal) => ({ ...file, ordinal })))
    const subfiles = files.map((_, ordinal) => unityFile(source, directory, ordinal, decode))
    expect(text(await subfiles[0]!.read(0, 6))).toBe('bcdefg')
    expect(text(await subfiles[0]!.read(1, 4))).toBe('cdef')
    expect(text(await subfiles[1]!.read(0, 1))).toBe('h')
    expect(text(await subfiles[2]!.read(0, 16))).toBe('alpha-beta-alpha')
    expect(text(await subfiles[2]!.read(5, 6))).toBe('-beta-')
    expect(await subfiles[3]!.read(0, 0)).toEqual(new Uint8Array())
    expect(subfiles[0]!.token).not.toBe(subfiles[1]!.token)
    await expect(subfiles[1]!.read(0, 2)).rejects.toThrow()
  },
)

test('directory and subfile reads honor exact physical ranges and skip unrelated blocks', async () => {
  const { bytes, bodyAt, tableAt } = fixture(7, true, true, 3)
  const requests: number[][] = []
  const source = byteSource(
    { token: 'archive', version: '1', size: bytes.length },
    async (range) => {
      requests.push([range.offset, range.length])
      return { origin: range, bytes: bytes.slice(range.offset, range.offset + range.length) }
    },
  )
  const directory = await readUnityDirectory(source, decode)
  for (const [at, n] of requests) expect(at! + n! <= bodyAt || at! >= tableAt).toBe(true)
  requests.length = 0
  const file = unityFile(source, directory, 0, decode)
  expect(text(await file.read(0, 6))).toBe('bcdefg')
  expect(requests).toEqual([
    [bodyAt + 1, 1],
    [bodyAt + 2, 3],
    [bodyAt + 5, 3],
    [bodyAt + 8, 1],
  ])
  requests.length = 0
  expect(text(await file.read(2, 1))).toBe('d')
  expect(requests).toEqual([[bodyAt + 2, 3]])
  requests.length = 0
  expect(await file.read(6, 0)).toHaveLength(0)
  expect(requests).toEqual([])
})

test('child identity survives worker transfer and reindexing but never a changed source', async () => {
  const { bytes } = fixture()
  const original = memorySource(bytes, 'stable', 'one')
  const directory = await readUnityDirectory(original, decode)
  const expected = unityFileOrigin(structuredClone(directory), 0)
  const copy = memorySource(bytes, 'stable', 'one')
  const reopened = await readUnityDirectory(copy, decode)
  assertOrigin(unityFile(copy, reopened, 0, decode), expected)
  const changed = memorySource(bytes, 'stable', 'two')
  const next = await readUnityDirectory(changed, decode)
  expect(() => unityFile(changed, directory, 0, decode)).toThrow(/version/)
  expect(() => assertOrigin(unityFileOrigin(next, 0), expected)).toThrow(/version/)
  for (const i of [-1, 0.5, 4]) expect(() => unityFileOrigin(directory, i)).toThrow(/ordinal/)
})

test('abort before and during reads never returns a partial file', async () => {
  const { bytes } = fixture()
  const source = memorySource(bytes)
  const aborted = AbortSignal.abort(new Error('Stopped'))
  await expect(readUnityDirectory(source, decode, aborted)).rejects.toThrow(/Stopped/)
  const d = await readUnityDirectory(source, decode)
  const c = new AbortController()
  let calls = 0
  const file = unityFile(source, d, 0, (...args) => {
    calls++
    const out = decode(...args)
    c.abort(new Error('Cancelled during decode'))
    return out
  })
  await expect(file.read(0, 6, c.signal)).rejects.toThrow(/Cancelled/)
  expect(calls).toBe(1)
  await expect(file.read(0, 0, aborted)).rejects.toThrow(/Stopped/)
})

test('a provider cannot change version or truncate a requested window during a read', async () => {
  const source = memorySource(fixture().bytes)
  const short: ByteSource = {
    ...source,
    async read(at, n) {
      return source.read(at, n - 1)
    },
  }
  await expect(readUnityDirectory(short, decode)).rejects.toThrow(/Incomplete/)
  const changed = {
    ...source,
    async read(at: number, n: number) {
      const value = await source.read(at, n)
      changed.version = 'different'
      return value
    },
  }
  await expect(readUnityDirectory(changed, decode)).rejects.toThrow(/version/)
})

test('raw regions larger than the read budget remain byte-addressable', async () => {
  const { bytes, data, fields, tableAt, bodyAt } = fixture()
  const size = maxWindow + 2048
  const extra = size - 2
  data.setBigUint64(fields, BigInt(bytes.length + extra))
  data.setUint32(tableAt + 20, size)
  data.setUint32(tableAt + 24, size)
  const firstFile = tableAt + 24 + blocks.length * 10
  data.setBigUint64(firstFile + 8, BigInt(size - 1))
  const calls: number[] = []
  const source = byteSource(
    { token: 'sparse', version: '1', size: bytes.length + extra },
    async (range) => {
      if (range.offset < bodyAt)
        return { origin: range, bytes: bytes.slice(range.offset, range.offset + range.length) }
      calls.push(range.length)
      expect(range.offset).toBe(bodyAt + size - 3)
      return { origin: range, bytes: utf8('end') }
    },
  )
  const d = await readUnityDirectory(source, decode)
  const file = unityFile(source, d, 0, decode)
  expect(text(await file.read(file.size - 3, 3))).toBe('end')
  await expect(file.read(0, maxWindow + 1)).rejects.toThrow(/window/)
  expect(calls).toEqual([3])
})

test('a large compressed block prevents the entire read before the first raw fragment', async () => {
  const { bytes, data, tableAt } = fixture()
  data.setUint32(tableAt + 30, maxWindow + 1)
  const source = memorySource(bytes)
  const d = await readUnityDirectory(source, decode)
  let calls = 0
  const child = unityFile(
    {
      ...source,
      async read(at, n) {
        calls++
        return source.read(at, n)
      },
    },
    d,
    0,
    decode,
  )
  await expect(child.read(0, 2)).rejects.toThrow(/decoder limit/)
  expect(calls).toBe(0)
  expect(text(await child.read(0, 1))).toBe('b')
})

test('rejects unsupported layouts, invalid extents, unbounded collections and invalid UTF-8', async () => {
  const { fields, tableAt } = fixture()
  const file = tableAt + 24 + 10 * blocks.length
  const issues = [
    [0, 0],
    [8, 9],
    [fields, 0x200000],
    [fields + 8, 0],
    [fields + 12, 0xffffffff],
    [fields + 16, 0],
    [fields + 16, 0x440],
    [fields + 16, 0x44],
    [tableAt + 16, 0xffffffff],
    [tableAt + 20, 0],
    [tableAt + 24, 1],
    [tableAt + 34, 0xffffffff],
    [file - 4, 0xffffffff],
    [file, 0x200000],
    [file + 12, 25],
    [file + 20, 0xffffffff],
  ]
  for (const [at, n] of issues) {
    const { bytes, data } = fixture()
    data.setUint32(at!, n!)
    await expect(readUnityDirectory(memorySource(bytes), decode)).rejects.toThrow()
  }
  const bad = fixture()
  bad.data.setUint16(tableAt + 28, 4)
  await expect(readUnityDirectory(memorySource(bad.bytes), decode)).rejects.toThrow(/method/)
  const old = fixture(6, false, true, 0, '5.6.2f1')
  await expect(readUnityDirectory(memorySource(old.bytes), decode)).rejects.toThrow(/legacy/)
})

test('corrupt compressed input is rejected with a physical block location', async () => {
  const { bytes, bodyAt } = fixture()
  bytes[bodyAt + 2] = 0xf0
  const source = memorySource(bytes)
  const directory = await readUnityDirectory(source, decode)
  await expect(unityFile(source, directory, 0, decode).read(1, 1)).rejects.toThrow(
    'byte ' + (bodyAt + 2),
  )
  const compressed = fixture(7, true, false, 3)
  compressed.data.setUint32(compressed.fields + 12, 500)
  await expect(readUnityDirectory(memorySource(compressed.bytes), decode)).rejects.toThrow()
})

test('the directory codec is independent of the data block codec', async () => {
  // Raw LZMA1 table containing one uncompressed block and one two-byte file.
  const table = Uint8Array.of(
    93,
    0,
    16,
    0,
    0,
    0,
    0,
    102,
    218,
    103,
    152,
    84,
    58,
    117,
    83,
    222,
    33,
    159,
    193,
    164,
    150,
    93,
    33,
    138,
    120,
    132,
    198,
    42,
    225,
    2,
    114,
    63,
    255,
    254,
    164,
    24,
    0,
  )
  const prefix = join(named('UnityFS'), big(6), named('5.x.x'), named('5.6.2f1'))
  const length = prefix.length + 20 + table.length + 4
  const source = memorySource(
    join(prefix, big(length, 8), big(table.length), big(62), big(0xc1), utf8('abcd'), table),
  )
  const d = await readUnityDirectory(source, decode)
  expect(d.tableKind).toBe(1)
  expect(d.files).toEqual([{ ordinal: 0, offset: 1, size: 2, flags: 4, path: 'payload' }])
  expect(text(await unityFile(source, d, 0, decode).read(0, 2))).toBe('bc')
})
