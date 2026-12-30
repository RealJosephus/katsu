import { expect, it } from 'vitest'
import { readMakerSkin } from '../../src/assets/makerSkin'
import { memorySource } from '../../src/io/source'
import { makerSkinFiles } from '../fixtures/maker'

it('resolves the full menu set from the selected sibling and flips texture rows once', async () => {
  const { assets, resource } = makerSkinFiles()
  const skin = await readMakerSkin(memorySource(assets), memorySource(resource))
  expect(skin.size).toBe(10)
  const icon = skin.get('mm_face')!
  expect(icon.size).toBe(64)
  expect([...icon.rgba.slice(0, 4)]).toEqual([120, 0, 63, 255])
  expect([...icon.rgba.slice(-4)]).toEqual([120, 63, 0, 255])
  expect(skin.get('sld_thumb_01')!.size).toBe(40)
  await expect(
    readMakerSkin(memorySource(assets), memorySource(resource.subarray(1))),
  ).rejects.toThrow('Truncated')
})

it('rejects ambiguous sprite names, mismatched streams and unsupported layouts before reading pixels', async () => {
  for (const [find, replace, reason] of [
    ['mm_body', 'mm_face', 'Ambiguous'],
    ['mm_body', 'mm_missing'.slice(0, 7), 'Missing'],
    ['sharedassets2.assets.resS', 'sharedassets3.assets.resS', 'Unsupported'],
    ['5.6.2f1', '5.6.2f2', 'Unsupported'],
  ] as const) {
    const { assets, resource } = makerSkinFiles()
    assets.write(replace, assets.indexOf(find))
    const stream = {
      ...memorySource(resource),
      read: async () => {
        throw new Error('Unexpected pixel read')
      },
    }
    await expect(readMakerSkin(memorySource(assets), stream)).rejects.toThrow(reason)
  }
})
