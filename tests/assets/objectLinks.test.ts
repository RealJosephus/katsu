import { describe, expect, it } from 'vitest'
import { readObjectLinks } from '../../src/assets/objectLinks'
import { readObjectFields } from '../../src/assets/objectFields'
import { readSerializedFile } from '../../src/assets/serialized'
import { byteSource, memorySource, readSpans } from '../../src/io/source'

const key = 9007199254740993n
const missing = key - 1n
const streamPath = 'archive:/Owner/Another.resS'
const align = 0x4000

// One custom v17 class. Its tree declares an aligned byte, names at two
// depths, an opaque field, an array of pairs, and a stream reference.
function fixture(little = true) {
  const b = Buffer.alloc(4096)
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let pos = 20
  function bytes(value: string) {
    pos += b.write(value, pos)
  }
  function i32(value: number) {
    view.setUint32(pos, value, little)
    pos += 4
  }
  function i64(value: bigint) {
    view.setBigInt64(pos, value, little)
    pos += 8
  }
  function pad(n = 4) {
    pos = Math.ceil(pos / n) * n
  }
  function text(value: string) {
    i32(Buffer.byteLength(value))
    bytes(value)
    pad()
  }
  bytes('5.6.2f1\0')
  i32(19)
  b[pos++] = 1
  i32(1)
  i32(733)
  b[pos++] = 0
  b.fill(255, pos, pos + 2)
  pos += 18
  const tree = pos
  pos += 8
  let count = 0
  let labels = ''
  function node(level: number, type: string, name: string, size = -1, mask = 0) {
    const at = pos
    view.setInt16(pos, 1, little)
    pos += 2
    b[pos++] = level
    b[pos++] = Number(type === 'Array' || type === 'TypelessData')
    i32(labels.length)
    labels += type + '\0'
    i32(labels.length)
    labels += name + '\0'
    i32(size)
    i32(count++)
    i32(mask)
    return at
  }
  function string(level: number, name: string) {
    node(level, 'string', name)
    node(level + 1, 'Array', 'Array', -1, align)
    node(level + 2, 'int', 'size', 4)
    node(level + 2, 'char', 'data', 1)
  }
  node(0, 'TestClass', 'Base')
  node(1, 'UInt8', 'flag', 1, align)
  node(1, 'Nested', 'other')
  string(2, 'm_Name')
  string(1, 'm_Name')
  node(1, 'TypelessData', 'pixels', -1, align)
  node(2, 'int', 'size', 4)
  node(2, 'UInt8', 'data', 1)
  node(1, 'vector', 'entries')
  node(2, 'Array', 'Array')
  node(3, 'int', 'size', 4)
  node(3, 'pair', 'data', 16)
  node(4, 'int', 'first', 4)
  const ptrNode = node(4, 'PPtr<Object>', 'second', 12)
  node(5, 'int', 'm_FileID', 4)
  const pathNode = node(5, 'SInt64', 'm_PathID', 8)
  const streamNode = node(1, 'StreamingInfo', 'm_StreamData')
  node(2, 'unsigned int', 'offset', 4)
  node(2, 'unsigned int', 'size', 4)
  string(2, 'path')
  view.setUint32(tree, count, little)
  view.setUint32(tree + 4, labels.length, little)
  bytes(labels)
  i32(1)
  pad()
  i64(key)
  i32(0)
  const objectSize = pos
  i32(0)
  i32(0)
  i32(0)
  i32(1)
  pos++
  b.fill(0x5c, pos, pos + 16)
  pos += 16
  i32(2)
  bytes('archive:/Other\0\0')
  b.writeUInt32BE(pos - 20, 0)
  pad(16)
  const body = pos
  b.writeUInt32BE(17, 8)
  b.writeUInt32BE(body, 12)
  b[16] = little ? 0 : 1
  b[pos++] = 1
  pad()
  text('Not the root name')
  const name = pos
  text('Blue \u2605')
  const pixels = pos
  i32(13)
  // Plausible pointer bytes in a binary field must not become an edge.
  i32(1)
  i64(88n)
  b[pos++] = 255
  pad()
  const array = pos
  i32(4)
  for (const [id, path] of [
    [0, key],
    [0, missing],
    [1, -key],
    [0, 0n],
  ] as const) {
    i32(42)
    i32(id)
    i64(path)
  }
  const stream = pos
  i32(0xf0000010)
  i32(17)
  text(streamPath)
  view.setUint32(objectSize, pos - body, little)
  b.writeUInt32BE(pos, 4)
  return {
    bytes: b.subarray(0, pos),
    body,
    objectSize,
    ptrNode,
    pathNode,
    streamNode,
    name,
    pixels,
    array,
    stream,
  }
}

async function parse(bytes: Uint8Array) {
  const source = memorySource(bytes, 'demo', 'original')
  const file = await readSerializedFile(source)
  return readObjectLinks(source, file, key)
}

describe('Unity v17 object links', () => {
  it.each([true, false])(
    'projects typed fields in the same scan, littleEndian=%s',
    async (little) => {
      const f = fixture(little)
      const source = memorySource(f.bytes)
      const file = await readSerializedFile(source)
      const fields = await readObjectFields(source, file, key)
      expect(fields.links).toEqual(await readObjectLinks(source, file, key))
      expect(fields.flag('flag', 'UInt8')).toBe(true)
      expect(fields.text('other.m_Name')).toBe('Not the root name')
      expect(fields.text('m_Name')).toBe('Blue \u2605')
      expect(fields.count('entries')).toBe(4)
      expect(fields.int('entries[3].first')).toBe(42)
      expect(() => fields.int('entries[4].first')).toThrow('Expected int')
      expect(() => fields.uint('entries[0].first')).toThrow('Expected unsigned int')
      expect(() => fields.words('entries')).toThrow('packed vector')
      expect(() => fields.float('flag')).toThrow('Expected float')
      const changed = { ...source, version: 'changed' }
      await expect(readObjectFields(changed, file, key)).rejects.toThrow('version')
      f.bytes[f.body] = 9
      const invalid = memorySource(f.bytes)
      const bad = await readObjectFields(invalid, await readSerializedFile(invalid), key)
      expect(() => bad.flag('flag', 'UInt8')).toThrow('Invalid flag')
    },
  )

  it.each([true, false])(
    'walks an embedded tree without narrowing IDs, littleEndian=%s',
    async (little) => {
      const f = fixture(little)
      const source = memorySource(f.bytes)
      const file = await readSerializedFile(source)
      const links = await readObjectLinks(source, file, key)
      expect(links.name).toBe('Blue \u2605')
      expect(links.nameRange).toMatchObject({ offset: f.name + 4, length: 8 })
      expect(new TextDecoder().decode(await readSpans(source, [links.nameRange!]))).toBe(links.name)
      expect(links.pathId).toBe(key)
      expect(links.pointers).toHaveLength(4)
      expect(links.pointers.map((p) => [p.field, p.fileId, p.pathId, p.kind])).toEqual([
        ['entries[0].second', 0, key, 'local'],
        ['entries[1].second', 0, missing, 'missing'],
        ['entries[2].second', 1, -key, 'external'],
        ['entries[3].second', 0, 0n, 'null'],
      ])
      for (const [i, p] of links.pointers.entries()) {
        expect(p.type).toBe('PPtr<Object>')
        expect(p.range).toMatchObject({
          token: source.token,
          version: source.version,
          offset: f.array + 8 + i * 16,
          length: 12,
        })
        expect(p.target).toBe(i === 0 ? file.objects.get(key)!.range : null)
        expect(p.external).toBe(i === 2 ? file.externals[0] : null)
      }
      expect(links.pointers[2]!.external).toMatchObject({
        guid: '5c'.repeat(16),
        path: 'archive:/Other',
      })
      expect(links.streams).toMatchObject([
        {
          field: 'm_StreamData',
          path: streamPath,
          offset: 0xf0000010n,
          size: 17,
          range: { offset: f.stream, length: f.bytes.length - f.stream },
        },
      ])
    },
  )

  it('skips a 128 MiB inline image before reading following links', async () => {
    const f = fixture()
    const delta = 128 * 1024 * 1024
    const prefix = f.bytes.subarray(0, f.pixels + 4)
    prefix.writeUInt32BE(f.bytes.length + delta, 4)
    prefix.writeUInt32LE(f.bytes.length + delta - f.body, f.objectSize)
    prefix.writeUInt32LE(delta + 13, f.pixels)
    const requests: number[][] = []
    const source = byteSource(
      { token: 'large', version: 'a', size: f.bytes.length + delta },
      async (range) => {
        const bytes = new Uint8Array(range.length)
        for (let i = 0; i < range.length; i++) {
          const at = range.offset + i
          bytes[i] = prefix[at] ?? f.bytes[at - delta] ?? 0
        }
        requests.push([range.offset, range.length])
        return { origin: range, bytes }
      },
    )
    const file = await readSerializedFile(source)
    const result = await readObjectLinks(source, file, key)
    expect(result.streams[0]!.range.offset).toBe(f.stream + delta)
    expect(result.pointers[0]!.pathId).toBe(key)
    expect(requests.reduce((n, r) => n + r[1]!, 0)).toBeLessThan(8192)
    await expect(readObjectFields(source, file, key)).rejects.toThrow('Object field budget')
    const fields = await readObjectFields(source, file, key, undefined, 'pixels')
    expect(fields.binary).toMatchObject({ offset: f.pixels + 4, length: delta + 13 })
    expect(fields.links).toEqual(result)
    expect(fields.text('m_Name')).toBe(result.name)
    expect(fields.count('entries')).toBe(result.pointers.length)
    expect(() => fields.bytes('pixels')).toThrow('TypelessData')
    await expect(readObjectFields(source, file, key, undefined, 'entries')).rejects.toThrow(
      'binary field',
    )
    expect(requests.reduce((n, r) => n + r[1]!, 0)).toBeLessThan(24576)
    expect(requests.some((r) => r[0]! > f.pixels + 4096 && r[0]! < f.array + delta)).toBe(false)
  })

  it('does not trust unsupported layouts even when the object bytes look plausible', async () => {
    const f = fixture()
    for (const [at, value] of [
      [f.ptrNode + 12, 11],
      [f.pathNode + 12, 4],
      [f.streamNode + 12, 8],
      [f.streamNode + 24 + 20, align],
    ] as const) {
      const bad = Buffer.from(f.bytes)
      bad.writeInt32LE(value, at)
      await expect(parse(bad)).rejects.toThrow('Serialized type')
    }
    const source = memorySource(f.bytes)
    const file = await readSerializedFile(source)
    await expect(readObjectLinks(source, { ...file, hasTypeTree: false }, key)).rejects.toThrow(
      'embedded',
    )
    await expect(readObjectLinks(source, { ...file, formatVersion: 18 }, key)).rejects.toThrow(
      'v17',
    )
    await expect(readObjectLinks(source, file, missing)).rejects.toThrow('Missing object')
    await expect(readObjectLinks(memorySource(f.bytes), file, key)).rejects.toThrow('version')
    await expect(readObjectLinks(source, file, key, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    })
  })

  it('distinguishes an empty stream record from a missing field', async () => {
    const f = fixture()
    const bytes = f.bytes.subarray(0, f.stream + 12)
    bytes.fill(0, f.stream)
    bytes.writeUInt32BE(bytes.length, 4)
    bytes.writeUInt32LE(bytes.length - f.body, f.objectSize)
    const links = await parse(bytes)
    expect(links.streams).toMatchObject([
      {
        field: 'm_StreamData',
        path: '',
        offset: 0n,
        size: 0,
        range: { offset: f.stream, length: 12 },
      },
    ])
    expect(links.pointers).toHaveLength(4)
  })

  it('does not publish links after cancellation or an object provider version change', async () => {
    const f = fixture()
    const source = memorySource(f.bytes)
    const directory = await readSerializedFile(source)
    for (const cancel of [true, false]) {
      const controller = new AbortController()
      const reader = byteSource(source, async (range) => {
        const bytes = await source.read(range.offset, range.length)
        if (cancel) controller.abort()
        return { origin: cancel ? source : { ...source, version: 'changed' }, bytes }
      })
      const task = readObjectLinks(reader, directory, key, controller.signal)
      if (cancel) await expect(task).rejects.toMatchObject({ name: 'AbortError' })
      else await expect(task).rejects.toThrow('version')
    }
  })

  it('rejects invalid external indices, impossible counts, bad strings and field overruns', async () => {
    const f = fixture()
    for (const [at, value, reason] of [
      [f.array + 8, -1, 'Invalid PPtr file index'],
      [f.array + 8, 2, 'Invalid PPtr file index'],
      [f.array, -1, 'Negative length'],
      [f.array, 0x7fffffff, 'array size'],
      [f.array, 0, 'object data'],
      [f.pixels, 0x7fffffff, 'field length'],
      [f.name, 0x7fffffff, 'String budget'],
      [f.stream + 8, 0x7fff, 'field length'],
      [f.objectSize, f.bytes.length - f.body - 1, 'field length'],
    ] as const) {
      const bad = Buffer.from(f.bytes)
      bad.writeInt32LE(value, at)
      await expect(parse(bad)).rejects.toThrow(reason)
    }
    for (const pos of [f.name + 4, f.stream + 12]) {
      const bad = Buffer.from(f.bytes)
      bad[pos] = 255
      await expect(parse(bad)).rejects.toThrow('Invalid UTF-8')
    }
  })
})
