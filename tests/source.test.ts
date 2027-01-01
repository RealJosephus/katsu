import { openAsBlob, readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import {
  blobSource,
  byteLength,
  byteSource,
  maxWindow,
  memorySource,
  readSpans,
  span,
  subspan,
} from '../src/io/source'

it('matches a real file and memory including nonzero and end windows', async () => {
  const path = 'package.json'
  const original = readFileSync(path)
  const source = memorySource(original)
  const file = blobSource(await openAsBlob(path))
  original.fill(0)
  const window = subspan(span(source, 3, 20), 4, 10)
  expect(window.offset).toBe(7)
  expect(Object.isFrozen(window)).toBe(true)
  expect(() => subspan(window, 9, 2)).toThrow('Truncated')
  const bytes = await source.read(7, 10)
  expect(bytes).toEqual(await file.read(7, 10))
  structuredClone(bytes.buffer, { transfer: [bytes.buffer] })
  expect(bytes.length).toBe(0)
  expect(await source.read(7, 10)).toEqual(await file.read(7, 10))
  expect(await file.read(source.size, 0)).toHaveLength(0)
  expect(await readSpans(source, [span(source, 0, 7), window])).toEqual(await file.read(0, 17))
})

const id = { token: 'asset', size: maxWindow + 1, version: 'v1' }
it('coalesces small reads without sharing owned buffers or crossing snapshots', async () => {
  const blob = new Blob([Uint8Array.of(9, 8, 7, 6, 5)])
  const read = vi.spyOn(blob, 'arrayBuffer')
  const source = blobSource(blob)
  await expect(source.read(3, 3)).rejects.toThrow('Truncated')
  expect(read).not.toHaveBeenCalled()
  const [a, b] = await Promise.all([source.read(1, 2), source.read(2, 2)])
  a.fill(0)
  expect([...b]).toEqual([7, 6])
  structuredClone(b.buffer, { transfer: [b.buffer] })
  expect([...(await source.read(1, 3))]).toEqual([8, 7, 6])
  expect(read).toHaveBeenCalledTimes(1)
  await blobSource(blob).read(0, 1)
  expect(read).toHaveBeenCalledTimes(2)
  const large = new Blob([new Uint8Array(65537)])
  const whole = vi.spyOn(large, 'arrayBuffer')
  const part = vi.spyOn(large, 'slice')
  await blobSource(large).read(65534, 3)
  expect(whole).not.toHaveBeenCalled()
  expect(part).toHaveBeenCalledWith(65534, 65537)
})

it('rejects invalid windows and mismatched versions before I/O', async () => {
  const read = vi.fn(async () => ({ origin: id, bytes: new Uint8Array(0) }))
  const source = byteSource(id, read)
  for (const n of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    await expect(source.read(n, 1)).rejects.toThrow(RangeError)
    await expect(source.read(0, n)).rejects.toThrow(RangeError)
  }
  await expect(source.read(0, id.size)).rejects.toThrow('window')
  await expect(source.read(id.size - 1, 2)).rejects.toThrow('Truncated')
  expect(() => byteLength(Number.MAX_SAFE_INTEGER, 2)).toThrow('overflow')
  const first = span(id, 0, 1)
  for (const mismatch of [{ version: 'v0' }, { token: 'other' }, { size: id.size - 1 }]) {
    await expect(readSpans(source, [first, { ...first, ...mismatch }])).rejects.toThrow('version')
  }
  await expect(readSpans(source, [first, span(id, 1, maxWindow)])).rejects.toThrow('window')
  expect(read).not.toHaveBeenCalled()
})

it('reads disjoint Blob ranges without gaps and checks the full batch before taking any slices', async () => {
  const values = Uint8Array.from({ length: 70000 }, (_, i) => i & 255)
  const blob = new Blob([values])
  const part = vi.spyOn(blob, 'slice')
  const source = blobSource(blob)
  const first = span(source, 69998, 2),
    second = span(source, 0, 3)
  await expect(readSpans(source, [first, { ...second, version: 'old' }])).rejects.toThrow('version')
  await expect(source.readBatch!([first, { ...second, offset: source.size }])).rejects.toThrow(
    'Truncated',
  )
  await expect(source.readBatch!(Array(4097).fill(first))).rejects.toThrow('Too many')
  await expect(source.readBatch!(Array(1000).fill(span(source, 0, 70000)))).rejects.toThrow(
    'window',
  )
  expect(part).not.toHaveBeenCalled()
  const ranges = [first, second, first]
  const result = await readSpans(source, ranges)
  expect([...result]).toEqual([110, 111, 0, 1, 2, 110, 111])
  expect(part.mock.calls).toEqual([
    [69998, 70000],
    [0, 3],
    [69998, 70000],
  ])
  structuredClone(result.buffer, { transfer: [result.buffer] })
  expect(await readSpans(source, ranges)).toHaveLength(7)
})

it('rejects late cancellation, short reads and a changed version from a provider', async () => {
  const block = { origin: id, bytes: new Uint8Array([0]) }
  const controller = new AbortController()
  const provider = vi.fn(async () => block)
  const source = byteSource(id, provider)
  await expect(source.read(1, 2)).rejects.toThrow('byte 1')
  provider.mockResolvedValueOnce({ ...block, origin: { ...id, version: 'v2' } })
  await expect(source.read(0, 1)).rejects.toThrow('version')
  const late = source.read(0, 1, controller.signal)
  controller.abort()
  await expect(late).rejects.toMatchObject({ name: 'AbortError' })
  await expect(source.read(0, 1, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(provider).toHaveBeenCalledTimes(3)
})
