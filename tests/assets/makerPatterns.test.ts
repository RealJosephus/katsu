import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { readMakerPatterns } from '../../src/assets/makerPatterns'
import { readEyePatterns } from '../../src/formats/kk/eyePatterns'
import { memorySource } from '../../src/io/source'
import { characterList, eyeList, patternMenus } from './patternFixture'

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
