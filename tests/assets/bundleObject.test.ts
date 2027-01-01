import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { matchBundleExports, readBundleExports } from '../../src/assets/bundleObject'
import { memorySource } from '../../src/io/source'
import { textureArchive } from './textureFixture'

const { block } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const source = memorySource(
  textureArchive(undefined, undefined, 'Unrelated', [
    ['folder/a.tga', 2n],
    ['A', 3n],
    ['A', 4n],
    ['other/a.png', 3n],
    ['Broken', 999n],
  ]),
)

it('keeps export order, duplicates and unresolved pointers without opening unrelated assets', async () => {
  const { entries, ordinal } = await readBundleExports(source, block)
  expect(ordinal).toBe(0)
  expect(entries.map((e) => [e.fileId, e.classId])).toEqual([
    [0, 28],
    [0, 28],
    [0, 142],
    [0, 28],
    [0, null],
  ])
  expect(matchBundleExports(entries, 'a', 28)).toEqual([
    { key: 'folder/a.tga', pathId: 2n },
    { key: 'A', pathId: 3n },
    { key: 'other/a.png', pathId: 3n },
  ])
  expect(matchBundleExports(entries, 'A', 28)).toEqual([{ key: 'A', pathId: 3n }])
  expect(matchBundleExports(entries, 'A', 142)).toEqual([{ key: 'A', pathId: 4n }])
  expect(matchBundleExports(entries, 'A', 1)).toEqual([])
  expect(matchBundleExports(entries, 'Unrelated', 28)).toEqual([])
  expect(() => matchBundleExports(entries, 'Broken', 28)).toThrow('Unresolved')
  expect(() => matchBundleExports(entries, '', 28)).toThrow('Invalid')
})

it('propagates cancellation and requires the directory in the selected file', async () => {
  await expect(readBundleExports(source, block, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
  await expect(readBundleExports(memorySource(textureArchive()), block)).rejects.toThrow(
    'directory',
  )
})
