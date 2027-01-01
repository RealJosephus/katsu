import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { readMakerPatterns } from '../../src/assets/makerPatterns'
import { readMakerDetailTitles } from '../../src/assets/makerMenus'
import { readMakerTracking } from '../../src/assets/makerTracking'
import { readEyePatterns } from '../../src/formats/kk/eyePatterns'
import { memorySource } from '../../src/io/source'
import { characterList, eyeList, patternMenus } from './patternFixture'

it('matches opening detail titles by configured window type and rejects ambiguous or filtered lists', async () => {
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  expect(await readMakerDetailTitles(memorySource(patternMenus()), decode)).toEqual({
    face: 'Face paint options',
    body: 'Body options',
  })
  for (const fault of [
    'detailMissing',
    'detailDuplicate',
    'detailFilter',
    'detailName',
    'detailID',
  ] as const) {
    await expect(readMakerDetailTitles(memorySource(patternMenus(fault)), decode)).rejects.toThrow(
      'skin detail window',
    )
  }
})

it('matches a reordered Maker list by ID and keeps hidden eye entries out of the menu', async () => {
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  const characters = memorySource(characterList())
  const catalog = await readMakerPatterns(memorySource(patternMenus()), characters, decode)
  expect(catalog.brows[5]).toEqual({ id: 6, label: 'Option 6' })
  expect(catalog.mouth).toHaveLength(40)
  expect(catalog.eyes).toHaveLength(33)
  expect(catalog.eyes[30]).toEqual({
    id: 2,
    label: 'Option 2',
    morph: 7,
    showBase: false,
    showIris: true,
    special: {
      slot: 2,
      texture: { archive: 'chara/test.unity3d', name: 'Stars' },
      tiles: [2, 4, 1],
      sizeSpeed: 0,
      sizeWidth: 0,
      angleSpeed: -0.5,
      sway: 0,
    },
  })
  expect(catalog.eyes[29]?.overlay).toEqual({ archive: 'chara/light.unity3d', name: 'Spark' })
  expect(readEyePatterns(eyeList()).size).toBe(39)
  for (const fault of ['script', 'owner', 'link', 'duplicate', 'missing', 'invalid'] as const)
    await expect(
      readMakerPatterns(memorySource(patternMenus(fault)), characters, decode),
    ).rejects.toThrow()
})

it('rejects ambiguous, malformed or unsupported eye catalogs', () => {
  for (const fault of [
    'column',
    'row',
    'distribution',
    'number',
    'texture',
    'slot',
    'tiles',
    'morph',
    'trailing',
  ] as const)
    expect(() => readEyePatterns(eyeList(fault))).toThrow()
  expect(() => readEyePatterns(eyeList().subarray(0, -1))).toThrow()
})

it('resolves both tracking menus by command while preserving the original row order', async () => {
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  const { eyes, neck } = await readMakerTracking(memorySource(patternMenus()), decode)
  expect(eyes).toHaveLength(10)
  expect(neck).toHaveLength(11)
  expect(eyes[0]).toEqual({ id: 9, label: 'Track 9', pattern: 3, target: 0, adjustable: false })
  expect(eyes[1]).toEqual({ id: 8, label: 'Track 8', pattern: 1, target: 8, adjustable: true })
  expect(eyes[9]).toMatchObject({ id: 0, pattern: 1, target: 0, adjustable: false })
  expect(neck[0]).toMatchObject({ id: 0, pattern: 3, target: 0, adjustable: false })
  expect(neck[1]).toMatchObject({ id: 1, pattern: 1, target: 0, adjustable: false })
  expect(neck[2]).toMatchObject({ id: 2, pattern: 1, target: 1, adjustable: true })
  expect(neck[10]).toMatchObject({ id: 10, pattern: 2, target: 0, adjustable: false })
  for (const fault of [
    'script',
    'owner',
    'link',
    'duplicate',
    'trackingID',
    'trackingHeader',
    'trackingMissing',
    'trackingPattern',
    'trackingTarget',
    'trackingRate',
    'trackingRow',
    'trackingLabel',
  ] as const) {
    await expect(
      readMakerTracking(memorySource(patternMenus(fault)), decode),
      fault,
    ).rejects.toThrow()
  }
  const abort = AbortSignal.abort()
  await expect(readMakerTracking(memorySource(patternMenus()), decode, abort)).rejects.toBe(
    abort.reason,
  )
})
