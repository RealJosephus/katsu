import { readFile } from 'node:fs/promises'
import { beforeAll, expect, test } from 'vitest'
import { createBlockDecoder, type BlockDecoder } from '../../src/assets/blocks'
import {
  cachedUnityFile,
  readUnityDirectory,
  unityFile,
  unityFileOrigin,
} from '../../src/assets/unity'
import { assertOrigin, maxWindow, memorySource } from '../../src/io/source'

let decode: BlockDecoder
beforeAll(async () => {
  decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
})

const text = (b: Uint8Array) => new TextDecoder().decode(b)

// The default file combines three LZ4 literal runs with one raw region.
// Two records have the same name but different offsets in the first block.
async function bundle(first = 'abcd', version = 'v1', tinyBlocks = 0) {
  const b = Buffer.alloc(512 + tinyBlocks * 12)
  let pos = 0
  function raw(s: string) {
    pos += b.write(s, pos)
  }
  function u32(n: number) {
    pos = b.writeUInt32BE(n, pos)
  }
  function u64(n: number) {
    pos = b.writeBigUInt64BE(BigInt(n), pos)
  }

  raw('UnityFS\0')
  u32(6)
  raw('5.x.x\0' + '5.6.2f1\0')
  const header = pos
  pos += 16
  u32(0x40)
  const table = pos
  pos += 16
  const blocks = tinyBlocks
    ? Array.from({ length: tinyBlocks }, () => ['x', 2] as const)
    : ([
        [first, 2],
        ['efg', 3],
        ['hijk', 0],
        ['lmnop', 2],
      ] as const)
  u32(blocks.length)
  for (const [data, kind] of blocks) {
    u32(data.length)
    u32(data.length + Number(kind !== 0))
    pos = b.writeUInt16BE(kind, pos)
  }
  u32(2)
  for (const start of [0, 1]) {
    u64(start)
    u64((tinyBlocks || 16) - start)
    u32(4)
    raw('file\0')
  }
  b.writeUInt32BE(pos - table, header + 8)
  b.writeUInt32BE(pos - table, header + 12)
  const body = pos
  for (const [data, kind] of blocks) {
    if (kind) b[pos++] = data.length * 16
    raw(data)
  }
  b.writeBigUInt64BE(BigInt(pos), header)
  const parent = memorySource(b.subarray(0, pos), 'document', version)
  const directory = await readUnityDirectory(parent, decode)
  const requests: number[][] = []
  const source = {
    ...parent,
    async read(at: number, n: number, signal?: AbortSignal) {
      requests.push([at, n])
      return parent.read(at, n, signal)
    },
  }
  const decodes: number[] = []
  const count: BlockDecoder = (kind, packed, n) => {
    decodes.push(n)
    return decode(kind, packed, n)
  }
  return { source, directory, body, requests, decodes, count }
}

test('only compressed ranges start deferred decoding and late answers cannot publish stale bytes', async () => {
  const { source, directory, count, decodes } = await bundle()
  let start!: () => void
  let proceed!: () => void
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  const resume = new Promise<void>((resolve) => {
    proceed = resolve
  })
  const f = cachedUnityFile(source, directory, 0, async (...args) => {
    start()
    await resume
    return count(...args)
  })
  expect(text(await f.read(7, 4))).toBe('hijk')
  expect(decodes).toHaveLength(0)
  const control = new AbortController()
  const pending = f.read(4, 3, control.signal)
  await started
  control.abort()
  proceed()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(f.cachedBytes).toBe(0)
  expect(text(await f.read(4, 3))).toBe('efg')
  expect(decodes).toEqual([3, 3])
  expect(f.cachedBytes).toBe(3)
})

test('a rejected asynchronous codec reports the physical byte and keeps the file retryable', async () => {
  const { source, directory, body, count } = await bundle()
  let loading = true
  const f = cachedUnityFile(source, directory, 0, async (...args) => {
    if (loading) throw new Error('Unavailable codec')
    return count(...args)
  })
  await expect(f.read(4, 3)).rejects.toThrow(
    'Decode failed at byte ' + (body + 5) + ' (Error: Unavailable codec)',
  )
  expect(f.cachedBytes).toBe(0)
  expect(text(await f.read(7, 4))).toBe('hijk')
  loading = false
  expect(text(await f.read(4, 3))).toBe('efg')
})

test('reuses complete decoded blocks, keeps raw range reads and transfers independent outputs', async () => {
  const { source, directory, body, requests, decodes, count } = await bundle()
  const file = cachedUnityFile(source, directory, 0, count)
  assertOrigin(file, unityFileOrigin(directory, 0))
  const a = await file.read(2, 12)
  expect(text(a)).toBe('cdefghijklmn')
  expect(requests).toEqual([
    [body, 5],
    [body + 5, 4],
    [body + 9, 4],
    [body + 13, 6],
  ])
  expect(file.cachedBytes).toBe(12)
  a.fill(0)
  const b = await file.read(0, 7)
  expect(text(b)).toBe('abcdefg')
  structuredClone(b, { transfer: [b.buffer] })
  expect(b.byteLength).toBe(0)
  expect(text(await file.read(0, 7))).toBe('abcdefg')
  expect(text(await file.read(9, 7))).toBe('jklmnop')
  expect(requests.slice(4)).toEqual([[body + 11, 2]])
  expect(decodes).toEqual([4, 3, 5])
  await expect(file.read(16, 0)).resolves.toHaveLength(0)
  await expect(file.read(16, 1)).rejects.toThrow(/Truncated/)
  file.clearCache()
  expect(file.cachedBytes).toBe(0)
  expect(text(await file.read(1, 2))).toBe('bc')
  expect(decodes).toEqual([4, 3, 5, 4])
})

test('never shares entries by name, ordinal, decoder or stale version', async () => {
  const a = await bundle()
  const v1 = cachedUnityFile(a.source, a.directory, 0, a.count)
  const sibling = cachedUnityFile(a.source, a.directory, 1, a.count)
  const fresh = cachedUnityFile(a.source, a.directory, 0, a.count)
  expect(text(await v1.read(0, 2))).toBe('ab')
  expect(text(await sibling.read(0, 2))).toBe('bc')
  expect(text(await fresh.read(0, 2))).toBe('ab')
  expect(a.decodes).toEqual([4, 4, 4])
  const b = await bundle('1234', 'v2')
  expect(() => cachedUnityFile(b.source, a.directory, 0, a.count)).toThrow(/version/)
  const v2 = cachedUnityFile(b.source, b.directory, 0, b.count)
  expect(text(await v2.read(0, 2))).toBe('12')
  a.source.version = 'v2'
  await expect(v1.read(0, 1)).rejects.toThrow(/version/)
  expect(v1.cachedBytes).toBe(0)
  expect(a.requests).toHaveLength(3)
  a.source.version = 'v1'
  await v1.read(0, 1)
  expect(a.decodes).toHaveLength(4)
  expect(fresh.cachedBytes).toBe(4)
})

test('evicts the least recently used blocks by decoded bytes, including hit recency', async () => {
  const { source, directory, count, decodes } = await bundle()
  const file = cachedUnityFile(source, directory, 0, count, 9)
  await file.read(0, 7)
  expect(file.cachedBytes).toBe(7)
  await file.read(1, 1)
  await file.read(11, 1)
  expect(file.cachedBytes).toBe(9)
  await file.read(0, 1)
  expect(decodes).toEqual([4, 3, 5])
  await file.read(4, 1)
  expect(file.cachedBytes).toBe(7)
  expect(decodes).toEqual([4, 3, 5, 3])
  // A range larger than the budget retains only the most recent suffix.
  const bounded = cachedUnityFile(source, directory, 0, count, 8)
  await bounded.read(0, 16)
  expect(bounded.cachedBytes).toBe(8)
  decodes.length = 0
  await bounded.read(4, 1)
  await bounded.read(15, 1)
  await bounded.read(0, 1)
  expect(decodes).toEqual([4])
})

test('oversized blocks and uncached readers always decode without displacing smaller entries', async () => {
  const { source, directory, count, decodes } = await bundle()
  for (const limit of [-1, 0.5, NaN, Infinity, maxWindow + 1])
    expect(() => cachedUnityFile(source, directory, 0, count, limit)).toThrow(/cache byte limit/)
  const file = cachedUnityFile(source, directory, 0, count, 3)
  await file.read(4, 1)
  await file.read(0, 1)
  await file.read(0, 1)
  await file.read(4, 1)
  expect(file.cachedBytes).toBe(3)
  expect(decodes).toEqual([3, 4, 4])
  for (const reader of [
    cachedUnityFile(source, directory, 0, count, 0),
    unityFile(source, directory, 0, count),
  ]) {
    decodes.length = 0
    await reader.read(0, 1)
    await reader.read(0, 1)
    expect(decodes).toEqual([4, 4])
  }
})

test('bounds entry overhead for tiny compressed blocks', async () => {
  const { source, directory, count, decodes } = await bundle('abcd', 'v1', 4097)
  const file = cachedUnityFile(source, directory, 0, count)
  expect(text(await file.read(0, 4097))).toBe('x'.repeat(4097))
  expect(file.cachedBytes).toBe(4096)
  decodes.length = 0
  await file.read(1, 1)
  await file.read(0, 1)
  expect(decodes).toEqual([1])
})

test('decoder backing storage is never exposed or retained', async () => {
  const { source, directory, count } = await bundle()
  const scratch = new Uint8Array(4096)
  const file = cachedUnityFile(source, directory, 0, (...args) => {
    scratch.set(count(...args), 100)
    return scratch.subarray(100, 100 + args[2])
  })
  expect(text(await file.read(0, 7))).toBe('abcdefg')
  scratch.fill(0)
  expect(text(await file.read(0, 7))).toBe('abcdefg')
  expect(file.cachedBytes).toBe(7)
})

test('an aborted second block cannot publish the first block or evict resident data', async () => {
  const { source, directory, count, decodes } = await bundle()
  const aborted = new AbortController()
  let abort = false
  const file = cachedUnityFile(
    source,
    directory,
    0,
    (...args) => {
      const value = count(...args)
      if (abort && args[2] === 3) aborted.abort(new Error('Stopped'))
      return value
    },
    7,
  )
  await file.read(11, 1)
  abort = true
  await expect(file.read(0, 7, aborted.signal)).rejects.toThrow(/Stopped/)
  expect(file.cachedBytes).toBe(5)
  await expect(file.read(11, 1, aborted.signal)).rejects.toThrow(/Stopped/)
  await file.read(11, 1)
  await file.read(0, 1)
  expect(decodes).toEqual([5, 4, 3, 4])
})

test('checks abort and version again before publishing a completed decode', async () => {
  for (const change of ['abort', 'version']) {
    const { source, directory, count } = await bundle()
    const c = new AbortController()
    const file = cachedUnityFile(source, directory, 0, (...args) => {
      queueMicrotask(() => {
        if (change === 'abort') c.abort(new Error('Stopped'))
        else source.version = 'changed'
      })
      return count(...args)
    })
    await expect(file.read(0, 1, c.signal)).rejects.toThrow(
      change === 'abort' ? /Stopped/ : /version/,
    )
    expect(file.cachedBytes).toBe(0)
  }
})

test('late completion after clearing never refills the old cache generation', async () => {
  const { source, directory, count, decodes } = await bundle()
  const file = cachedUnityFile(source, directory, 0, count)
  const pending = file.read(0, 7)
  file.clearCache()
  expect(text(await pending)).toBe('abcdefg')
  expect(file.cachedBytes).toBe(0)
  await file.read(0, 7)
  expect(decodes).toEqual([4, 3, 4, 3])
  expect(file.cachedBytes).toBe(7)
})

test('an independent successful read survives cancellation of a concurrent request', async () => {
  const { source, directory, count } = await bundle()
  const file = cachedUnityFile(source, directory, 0, count)
  const c = new AbortController()
  const left = file.read(0, 7, c.signal)
  const right = file.read(4, 3)
  c.abort()
  const [a, b] = await Promise.allSettled([left, right])
  expect(a.status).toBe('rejected')
  expect(b).toEqual({ status: 'fulfilled', value: new TextEncoder().encode('efg') })
  expect(file.cachedBytes).toBe(3)
})

test.each(['corrupt', 'short', 'size'])(
  'a %s block leaves the entire failed read uncached',
  async (fault) => {
    const { source, directory, count, body, requests } = await bundle()
    let broken = true
    const original = source.read
    source.read = async (at, n, signal) => {
      const result = await original(at, n, signal)
      if (broken && at === body + 5) {
        if (fault === 'short') return result.slice(1)
        if (fault === 'corrupt') result.fill(0xff)
      }
      return result
    }
    const file = cachedUnityFile(source, directory, 0, (...args) => {
      if (broken && fault === 'size' && args[2] === 3) return new Uint8Array(1)
      return count(...args)
    })
    await expect(file.read(0, 7)).rejects.toThrow('byte ' + (body + 5))
    expect(file.cachedBytes).toBe(0)
    broken = false
    expect(text(await file.read(0, 7))).toBe('abcdefg')
    expect(file.cachedBytes).toBe(7)
    expect(requests).toEqual([
      [body, 5],
      [body + 5, 4],
      [body, 5],
      [body + 5, 4],
    ])
  },
)
