import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { indexPlugins } from '../../src/formats/kk/plugins'
import { byteSource, maxWindow, memorySource, span } from '../../src/io/source'

it('indexes a nonterminal KKEx block without loading the intervening texture bytes', async () => {
  const size = maxWindow + 123
  const head = Buffer.concat([
    Uint8Array.of(0x82),
    encode('texture'),
    Uint8Array.of(0xc6, 0, 0, 0, 0),
  ])
  head.writeUInt32BE(size, head.length - 4)
  const value = encode([0, { info: [] }])
  const next = Buffer.concat([encode('resolver'), value])
  const start = 107
  const end = start + head.length + size + next.length
  const reads: number[] = []
  const source = byteSource({ token: 'test', version: 'a', size: end + 900 }, async (origin) => {
    expect(origin.offset).toBeGreaterThanOrEqual(start)
    expect(origin.offset + origin.length).toBeLessThanOrEqual(end)
    reads.push(origin.length)
    const bytes = new Uint8Array(origin.length)
    if (origin.offset === start) bytes.set(head)
    else if (origin.offset === end - next.length) bytes.set(next)
    else throw new Error('Unnecessary read')
    return { origin, bytes }
  })
  const index = await indexPlugins(source, span(source, start, end - start), 'resolver')
  expect(index).toEqual({
    count: 2,
    width: 1,
    body: start + 1,
    match: { start: end - next.length, value: end - value.length, end },
  })
  expect(reads).toEqual([16384, next.length])
})

it('rejects stale ranges, trailing fields, duplicate plugins and truncated neighboring records', async () => {
  const entry = Buffer.concat([encode('selected'), encode([0, {}])])
  const data = Buffer.concat([Uint8Array.of(0x82), entry, entry])
  const source = memorySource(data)
  const range = span(source, 0, source.size)
  await expect(indexPlugins(source, range, 'selected')).rejects.toThrow(/Duplicate/)
  await expect(indexPlugins(source, { ...range, version: 'other' }, 'selected')).rejects.toThrow(
    /version/,
  )
  await expect(indexPlugins(source, span(source, 0, entry.length + 2), 'selected')).rejects.toThrow(
    /Truncated/,
  )
  data[0] = 0x81
  const extra = memorySource(data)
  await expect(indexPlugins(extra, span(extra, 0, extra.size), 'selected')).rejects.toThrow(
    /Trailing/,
  )
  const stop = AbortSignal.abort()
  await expect(indexPlugins(source, range, 'selected', stop)).rejects.toBe(stop.reason)
})
