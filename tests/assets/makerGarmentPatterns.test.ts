import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { readMakerGarmentPatterns } from '../../src/assets/makerGarmentPatterns'
import { readGarmentPatterns } from '../../src/formats/kk/garmentPatterns'
import { memorySource } from '../../src/io/source'
import { garmentList } from './garmentList'
import { characterList } from './patternFixture'

const base = Array.from({ length: 39 }, (_, i) => 38 - i)

it('keeps distribution order, card IDs, main textures and thumbnails independent', async () => {
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  for (const [part, ids] of [
    [0, base],
    [13, [39]],
    [50, [201, 200]],
    [53, [202]],
  ] as const) {
    const script = 'mt_pattern_' + String(part).padStart(2, '0')
    const source = memorySource(characterList(script, garmentList(part, ids)))
    const patterns = await readMakerGarmentPatterns(source, part, decode)
    expect([...patterns.keys()]).toEqual(ids)
    for (const [id, row] of patterns) {
      expect(row).toMatchObject({
        id,
        distribution: part,
        possess: part ? 2 : 1,
        label: 'Option ' + id,
      })
    }
    await expect(readMakerGarmentPatterns(source, part === 0 ? 13 : 0, decode)).rejects.toThrow(
      'Missing',
    )
  }
  const patterns = readGarmentPatterns(garmentList(0, base), 0)
  expect(patterns.get(0)?.main).toBeUndefined()
  expect(patterns.get(0)?.thumbnail).toEqual({ archive: 'chara/etc.unity3d', name: 'thumb_none' })
  expect(patterns.get(36)?.main?.name).toBe('pattern37')
  expect(patterns.get(37)?.main?.name).toBe('pattern36')
  expect(patterns.get(36)?.thumbnail?.name).toBe('thumb_pattern37')
})

it('rejects ambiguous or incomplete pattern lists before resolving files', () => {
  for (const fault of [
    'category',
    'distribution',
    'path',
    'column',
    'id',
    'kind',
    'possession',
    'label',
    'main',
    'thumbnail',
    'variant',
  ] as const)
    expect(() => readGarmentPatterns(garmentList(50, [200, 201], fault), 50)).toThrow()
  for (const ids of [[200], [201, 201], [0, 200], [200, 201, 202]])
    expect(() => readGarmentPatterns(garmentList(50, ids), 50)).toThrow()
  expect(() => readGarmentPatterns(garmentList(0, base, 'empty'), 0)).toThrow()
  const valid = garmentList(53, [202])
  expect(() => readGarmentPatterns(valid, 54)).toThrow()
  expect(() => readGarmentPatterns(valid.subarray(0, -1), 53)).toThrow()
  expect(() => readGarmentPatterns(Buffer.concat([valid, Buffer.of(0)]), 53)).toThrow()
  expect(() => readGarmentPatterns(new Uint8Array(1024 * 1024 + 1), 0)).toThrow('Oversized')
})
