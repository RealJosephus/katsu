import { describe, expect, it } from 'vitest'
import { locateObject, readSerializedFile } from '../../src/assets/serialized'
import { byteSource, maxWindow, memorySource, readSpans } from '../../src/io/source'

const first = 9007199254740992n
const second = first + 1n
const last = -(1n << 63n)

// Independently build a v17 directory in file order. The record order is
// intentionally different from the order of the four-byte opaque bodies.
function fixture(little = true, tree = true) {
  const b = Buffer.alloc(1024)
  let at = 20
  function word(value: number) {
    if (little) b.writeUInt32LE(value >>> 0, at)
    else b.writeUInt32BE(value >>> 0, at)
    at += 4
  }
  function short(value: number) {
    if (little) b.writeInt16LE(value, at)
    else b.writeInt16BE(value, at)
    at += 2
  }
  function text(value: string) {
    at += b.write(value, at)
    b[at++] = 0
  }
  function path(value: bigint) {
    at = Math.ceil(at / 4) * 4
    if (little) b.writeBigInt64LE(value, at)
    else b.writeBigInt64BE(value, at)
    at += 8
  }
  function hash(byte: number) {
    b.fill(byte, at, at + 16)
    at += 16
  }
  function node(level: number, type: number, name: number) {
    short(2)
    b[at++] = level
    b[at++] = level
    word(type)
    word(name)
    word(level ? 4 : -1)
    word(level)
    word(level ? 0x4000 : 0)
  }
  const common = 0x80000000
  text('5.6.2f1')
  word(19)
  b[at++] = Number(tree)
  const typeCount = at
  word(2)
  word(114)
  b[at++] = 0
  const scriptIndex = at
  short(0)
  hash(0x11)
  hash(0xab)
  const treeStart = at
  if (tree) {
    word(2)
    word(7)
    node(0, common + 263, common + 55)
    node(1, common + 222, 0)
    text('weight')
  }
  word(28)
  b[at++] = 1
  short(-1)
  hash(0xfc)
  if (tree) {
    word(1)
    word(0)
    node(0, common + 874, common + 55)
  }
  const objectCount = at
  word(3)
  path(first)
  const row = at - 8
  word(8)
  word(4)
  word(0)
  path(second)
  word(0)
  word(4)
  word(1)
  path(last)
  word(4)
  word(4)
  word(1)
  const scripts = at
  word(1)
  word(1)
  path(second)
  const externals = at
  word(1)
  text('')
  hash(0xba)
  word(2)
  text('archive:/data')
  text('fixture')
  const metadataEnd = at
  const start = Math.ceil(at / 16) * 16
  b.set([11, 12, 13, 14, 21, 22, 23, 24, 31, 32, 33, 34], start)
  b.writeUInt32BE(metadataEnd - 20, 0)
  b.writeUInt32BE(start + 12, 4)
  b.writeUInt32BE(17, 8)
  b.writeUInt32BE(start, 12)
  b[16] = little ? 0 : 1
  return {
    bytes: b.subarray(0, start + 12),
    typeCount,
    scriptIndex,
    treeStart,
    objectCount,
    row,
    scripts,
    externals,
    metadataEnd,
    start,
  }
}

describe('Unity serialized file metadata', () => {
  it.each([true, false])(
    'keeps the common header big-endian with littleEndian=%s',
    async (little) => {
      const f = fixture(little)
      const source = memorySource(f.bytes, 'cab-a', 'version-a')
      const file = await readSerializedFile(source)
      expect(file).toMatchObject({
        formatVersion: 17,
        unityVersion: '5.6.2f1',
        littleEndian: little,
        targetPlatform: 19,
        hasTypeTree: true,
        metadata: { offset: 20, length: f.metadataEnd - 20 },
        data: { offset: f.start, length: 12 },
        userInformation: 'fixture',
        scripts: [{ fileIndex: 1, pathId: second }],
        externals: [{ name: '', type: 2, guid: 'ba'.repeat(16), path: 'archive:/data' }],
      })
      expect(file.types).toHaveLength(2)
      expect(file.types[0]).toMatchObject({
        classId: 114,
        stripped: false,
        scriptTypeIndex: 0,
        scriptId: '11'.repeat(16),
        typeHash: 'ab'.repeat(16),
        nodes: [
          {
            level: 0,
            type: 'MonoBehaviour',
            name: 'Base',
            index: 0,
            byteSize: -1,
            version: 2,
            flags: 0,
            metaFlags: 0,
          },
          {
            level: 1,
            type: 'int',
            name: 'weight',
            index: 1,
            byteSize: 4,
            version: 2,
            flags: 1,
            metaFlags: 0x4000,
          },
        ],
      })
      expect(file.types[1]).toMatchObject({
        classId: 28,
        stripped: true,
        scriptTypeIndex: -1,
        scriptId: null,
        typeHash: 'fc'.repeat(16),
        nodes: [{ type: 'Texture2D', name: 'Base' }],
      })
      expect(Number(first)).toBe(Number(second))
      expect([...file.objects.keys()]).toEqual([first, second, last])
      expect(file.objects.get(first)).toMatchObject({ classId: 114, typeIndex: 0, pathId: first })
      expect(file.objects.get(second)).toMatchObject({ classId: 28, typeIndex: 1, pathId: second })
      const ranges = [first, second, last].map((id) => locateObject(file, id))
      expect(ranges.map((r) => r.offset)).toEqual([f.start + 8, f.start, f.start + 4])
      expect(await readSpans(source, ranges)).toEqual(
        Uint8Array.of(31, 32, 33, 34, 11, 12, 13, 14, 21, 22, 23, 24),
      )
      expect(() => locateObject(file, 42n)).toThrow('Missing object')
      await expect(readSpans(memorySource(f.bytes, 'cab-b', 'version-a'), ranges)).rejects.toThrow(
        'version',
      )
      await expect(readSpans(memorySource(f.bytes, 'cab-a', 'version-b'), ranges)).rejects.toThrow(
        'version',
      )
    },
  )

  it('skips omitted trees and never reads the gap or payload, even above 2 GiB', async () => {
    const f = fixture(true, false)
    const body = 0x80000000
    f.bytes.writeUInt32BE(body + 12, 4)
    f.bytes.writeUInt32BE(body, 12)
    const calls: number[][] = []
    const source = byteSource({ token: 'large', version: 'a', size: body + 12 }, async (range) => {
      calls.push([range.offset, range.length])
      expect(range.offset + range.length).toBeLessThanOrEqual(f.metadataEnd)
      return {
        origin: range,
        bytes: Uint8Array.from(f.bytes.subarray(range.offset, range.offset + range.length)),
      }
    })
    const parsed = await readSerializedFile(source)
    expect(calls).toEqual([
      [0, 20],
      [20, f.metadataEnd - 20],
    ])
    expect(parsed.hasTypeTree).toBe(false)
    expect(parsed.types.map((t) => t.nodes)).toEqual([null, null])
    expect(locateObject(parsed, first)).toMatchObject({ offset: body + 8, length: 4 })
  })

  it('stops unsupported or out-of-range files before requesting metadata', async () => {
    const { bytes } = fixture()
    for (const [offset, value] of [
      [8, 16],
      [8, 18],
      [8, 22],
      [4, bytes.length + 1],
      [0, 0],
      [0, maxWindow + 1],
      [12, 20],
      [12, bytes.length + 1],
      [16, 0x02000000],
      [16, 1],
    ] as const) {
      const bad = Buffer.from(bytes)
      bad.writeUInt32BE(value, offset)
      const source = byteSource({ token: 'x', version: 'v', size: bytes.length }, async (range) => {
        if (range.offset !== 0) throw new Error('Second read')
        return { origin: range, bytes: Uint8Array.from(bad.subarray(0, range.length)) }
      })
      await expect(readSerializedFile(source)).rejects.toThrow(
        offset === 8 ? /Unsupported serialized file version/ : /Serialized file at byte/,
      )
    }
    await expect(readSerializedFile(memorySource(bytes.subarray(0, 19)))).rejects.toThrow(
      'Truncated',
    )
  })

  it('rejects malformed type records, tree levels and local or shared string pointers', async () => {
    const { bytes, typeCount, treeStart } = fixture()
    const root = treeStart + 8
    for (const [at, value] of [
      [typeCount, 0x7fffffff],
      [treeStart, 0],
      [treeStart, 0xffffffff],
      [treeStart + 4, 0x7fffffff],
      [root + 4, 0x80000001],
      [root + 24 + 8, 7],
      [root + 24 + 8, 1],
    ] as const) {
      const bad = Buffer.from(bytes)
      bad.writeUInt32LE(value, at)
      await expect(readSerializedFile(memorySource(bad))).rejects.toThrow()
    }
    for (const [at, value] of [
      [typeCount - 1, 2],
      [typeCount + 8, 2],
      [root + 2, 1],
      [root + 24 + 2, 0],
      [root + 24 + 2, 2],
      [root + 48, 0xff],
      [root + 54, 65],
    ] as const) {
      const bad = Buffer.from(bytes)
      bad[at] = value
      await expect(readSerializedFile(memorySource(bad))).rejects.toThrow()
    }
  })

  it('rejects bad object ownership, overlapping intervals and invalid trailing tables', async () => {
    const { bytes, row, objectCount, scripts, scriptIndex, externals, metadataEnd } = fixture()
    for (const [at, value] of [
      [objectCount, 0xffffffff],
      [row + 8, 0xffffffff],
      [row + 12, 5],
      [row + 16, 2],
      [row + 16, -1],
      [row + 20 + 8, 6],
      [scripts, 0x7fffffff],
      [scripts + 4, 2],
      [scripts + 4, -1],
      [externals, -1],
    ] as const) {
      const bad = Buffer.from(bytes)
      bad.writeUInt32LE(value >>> 0, at)
      await expect(readSerializedFile(memorySource(bad))).rejects.toThrow()
    }
    for (const index of [1, -2]) {
      const bad = Buffer.from(bytes)
      bad.writeInt16LE(index, scriptIndex)
      await expect(readSerializedFile(memorySource(bad))).rejects.toThrow('script type index')
    }
    for (const id of [first, 0n]) {
      const bad = Buffer.from(bytes)
      bad.writeBigInt64LE(id, row + 20)
      await expect(readSerializedFile(memorySource(bad))).rejects.toThrow('PathID')
    }
    const cut = Buffer.from(bytes)
    cut.writeUInt32BE(metadataEnd - 21, 0)
    await expect(readSerializedFile(memorySource(cut))).rejects.toThrow('Unterminated')
    const extra = Buffer.from(bytes)
    extra[metadataEnd - 2] = 0
    await expect(readSerializedFile(memorySource(extra))).rejects.toThrow('trailing metadata')
  })

  it('observes an abort event while parsing a large in-memory directory', async () => {
    const { bytes, objectCount, row, scripts, metadataEnd, start } = fixture()
    const extra = 16384
    const records = Buffer.alloc(extra * 20)
    for (let i = 0; i < extra; i++) {
      records.writeBigInt64LE(BigInt(i + 1), i * 20)
      records.writeUInt32LE(12 + i * 4, i * 20 + 8)
      records.writeUInt32LE(4, i * 20 + 12)
    }
    expect(scripts - row).toBe(60)
    const file = Buffer.concat([
      bytes.subarray(0, scripts),
      records,
      bytes.subarray(scripts),
      Buffer.alloc(extra * 4),
    ])
    file.writeUInt32BE(metadataEnd + records.length - 20, 0)
    file.writeUInt32BE(file.length, 4)
    file.writeUInt32BE(start + records.length, 12)
    file.writeUInt32LE(extra + 3, objectCount)
    const source = memorySource(file)
    const controller = new AbortController()
    const task = readSerializedFile(source, controller.signal)
    setTimeout(() => controller.abort(), 0)
    await expect(task).rejects.toMatchObject({ name: 'AbortError' })
    expect((await readSerializedFile(source)).objects.size).toBe(extra + 3)
  })

  it('rejects cancellation and a source version change during the second read', async () => {
    const { bytes } = fixture()
    for (const cancel of [true, false]) {
      const controller = new AbortController()
      const source = byteSource(
        { token: 'cab', size: bytes.length, version: 'v1' },
        async (range) => {
          if (cancel && range.offset === 20) controller.abort()
          const origin = range.offset === 20 ? { ...range, version: 'v2' } : range
          return {
            origin,
            bytes: Uint8Array.from(bytes.subarray(range.offset, range.offset + range.length)),
          }
        },
      )
      await expect(readSerializedFile(source, AbortSignal.abort())).rejects.toMatchObject({
        name: 'AbortError',
      })
      const task = readSerializedFile(source, controller.signal)
      if (cancel) await expect(task).rejects.toMatchObject({ name: 'AbortError' })
      else await expect(task).rejects.toThrow('version')
    }
  })
})
