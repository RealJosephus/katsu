import { expect, test } from '@playwright/test'
import { garmentList } from '../tests/assets/garmentList'
import { characterList } from '../tests/assets/patternFixture'
import { textureArchive } from '../tests/assets/textureFixture'
import { openRuntime } from './browser'

test('resolves garment patterns by list ID and archive path in the file worker', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ base, extra, main, thumbnail }) => {
      const path = '/web/legacy/maker.js'
      const {
        loadMakerGarmentPatterns,
        loadMakerGarmentTextures,
      }: typeof import('../src/web/legacy/maker') = await import(path)
      const { signal } = new AbortController()
      const file = (bytes: number[], name: string) =>
        new File([Uint8Array.from(bytes)], name + '.unity3d')
      const lists = [file(extra, '50'), file(base, '00')]
      const patterns = await loadMakerGarmentPatterns(lists, signal)
      const archives = new Map([
        ['chara/mt_pattern_00.unity3d', file(main, 'mt_pattern_00')],
        ['chara/thumb/mt_pattern_00.unity3d', file(thumbnail, 'mt_pattern_00')],
      ])
      const load = (ids: number[], kind: 'main' | 'thumbnail', compressed = true) =>
        loadMakerGarmentTextures(archives, patterns, new Set(ids), kind, compressed, signal)
      const images = await load([0, 36], 'main')
      const thumbs = await load([36], 'thumbnail')
      const decoded = await load([36], 'main', false)
      const failures: string[] = []
      for (const action of [
        () => load([201], 'main'),
        () => load([127], 'thumbnail'),
        () => load([37], 'main'),
        () => loadMakerGarmentPatterns([...lists, lists[0]!], signal),
        () => loadMakerGarmentPatterns(lists, AbortSignal.abort()),
      ]) {
        try {
          await action()
        } catch (error) {
          failures.push((error as Error).name)
        }
      }
      return {
        order: [...patterns.keys()].slice(-2),
        count: patterns.size,
        empty: images.get(0) === null,
        packed: images.get(36)?.format,
        thumb: thumbs.get(36)?.pixels[0],
        color: [...decoded.get(36)!.pixels.subarray(0, 4)],
        failures,
      }
    },
    {
      base: Array.from(
        characterList(
          'mt_pattern_00',
          garmentList(
            0,
            Array.from({ length: 39 }, (_, i) => i),
          ),
        ),
      ),
      extra: Array.from(characterList('mt_pattern_50', garmentList(50, [201, 200]))),
      main: Array.from(textureArchive(undefined, undefined, 'pattern37')),
      thumbnail: Array.from(
        textureArchive(
          undefined,
          { type: 3, count: 1, pixels: Buffer.alloc(48, 17) },
          'thumb_pattern37',
        ),
      ),
    },
  )
  expect(result).toEqual({
    order: [201, 200],
    count: 41,
    empty: true,
    packed: 'bc3',
    thumb: 17,
    color: [255, 0, 0, 255],
    failures: ['Error', 'Error', 'Error', 'Error', 'AbortError'],
  })
})
