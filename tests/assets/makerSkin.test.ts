import { expect, it } from 'vitest'
import { readMakerSkin } from '../../src/assets/makerSkin'
import { memorySource, readSpans, type Span } from '../../src/io/source'
import { makerSkinFiles } from '../fixtures/maker'

it('batches the selected descriptors and pixel windows without changing any sprite', async () => {
  const { assets, resource } = makerSkinFiles()
  const expected = await readMakerSkin(memorySource(assets), memorySource(resource))
  const batches: string[] = []
  function input(name: string, bytes: Uint8Array) {
    const source = memorySource(bytes)
    return {
      ...source,
      readBatch(ranges: readonly Span[], signal?: AbortSignal) {
        batches.push(name)
        return readSpans(source, ranges, signal)
      },
    }
  }
  const actual = await readMakerSkin(input('index', assets), input('pixels', resource))
  expect(batches).toEqual(['index', 'pixels'])
  expect([...actual.keys()]).toEqual([...expected.keys()])
  for (const [name, image] of actual)
    expect(Buffer.from(image.rgba).equals(Buffer.from(expected.get(name)!.rgba))).toBe(true)
})

it('resolves the full menu set from the selected sibling and flips texture rows once', async () => {
  const { assets, resource } = makerSkinFiles()
  const skin = await readMakerSkin(memorySource(assets), memorySource(resource))
  expect(skin.size).toBe(33)
  for (const name of [
    'menu_top',
    'up',
    'down',
    'prev',
    'next',
    'toggle_back',
    'toggle_check',
    'dd_main03',
    'dd_sub03',
    'list_line_a03',
    'sel_01',
    'radio_back',
    'radio_check',
    'btnKind',
    'btnKindOn',
    'window_back',
    'close',
    'Background',
  ] as const)
    expect(skin.get(name)).toMatchObject({ width: 32, height: 32 })
  expect([...skin.get('dd_main03')!.rgba.slice(1, 4)]).toEqual([5, 43, 255])
  expect([...skin.get('dd_sub03')!.rgba.slice(-3)]).toEqual([87, 51, 255])
  const rule = skin.get('separate')!
  expect([rule.width, rule.height, rule.rgba.length]).toEqual([20, 8, 640])
  expect([...rule.rgba.slice(1, 4)]).toEqual([0, 7, 255])
  const icon = skin.get('mm_face')!
  expect([icon.width, icon.height]).toEqual([64, 64])
  expect([...icon.rgba.slice(0, 4)]).toEqual([120, 0, 63, 255])
  expect([...icon.rgba.slice(-4)]).toEqual([120, 63, 0, 255])
  expect(skin.get('sld_thumb_01')).toMatchObject({ width: 40, height: 40 })
  expect(skin.get('thumb_sel')).toMatchObject({ width: 64, height: 64 })
  expect(skin.get('Background')!.rgba.byteLength).toBe(4096)
  expect([...skin.get('Background')!.rgba.slice(-3)]).toEqual([31, 0, 255])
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

it('requires valid full rectangles and 64-bit local links for packed dropdowns', async () => {
  for (const offset of [24, 60, 64, 68, 76, 132, 192, 276, 308, 316]) {
    const { assets, resource } = makerSkinFiles()
    const base = assets.indexOf('dd_main03') + 12
    assets.writeUInt32LE(0xffffffff, base + offset)
    await expect(readMakerSkin(memorySource(assets), memorySource(resource))).rejects.toThrow(
      /sprite|atlas/,
    )
  }
})
