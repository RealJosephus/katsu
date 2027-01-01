import { expect, it } from 'vitest'
import {
  readAccessorySettings,
  wardrobeModelName,
  wardrobeWeightTarget,
} from '../../src/formats/kk/wardrobeDetail'
import { memorySource } from '../../src/io/source'

it('uses the initialized Etc settings, without accepting nested or repeated overrides', async () => {
  const xml = (s: string) =>
    memorySource(new TextEncoder().encode('<System><Etc>' + s + '</Etc></System>'))
  expect(await readAccessorySettings(xml(''))).toEqual({
    loadHeadAccessory: true,
    loadAllAccessory: false,
  })
  expect(
    await readAccessorySettings(
      xml(
        '<Other><loadHeadAccessory>true</loadHeadAccessory></Other>' +
          '<loadHeadAccessory> False </loadHeadAccessory><loadAllAccessory><![CDATA[True]]></loadAllAccessory>',
      ),
    ),
  ).toEqual({ loadHeadAccessory: false, loadAllAccessory: true })
  const flag = '<loadAllAccessory>false</loadAllAccessory>'
  await expect(readAccessorySettings(xml(flag + flag))).rejects.toThrow('Duplicate')
  await expect(
    readAccessorySettings(xml('<loadHeadAccessory>1</loadHeadAccessory>')),
  ).rejects.toThrow('Invalid')
})

it('gates only low detail accessories, treating Kind and HideHair as integer values', () => {
  for (const loadHeadAccessory of [true, false]) {
    for (const loadAllAccessory of [true, false]) {
      const opt = { loadHeadAccessory, loadAllAccessory }
      const name = (category: number, kind: string, hair: string) =>
        wardrobeModelName(category, ['HideHair', 'Kind'], [hair, kind], 'Pin', 'low', opt)
      for (let category = 121; category <= 130; category++) {
        expect(wardrobeModelName(category, [], [], 'Pin', 'high', opt)).toBe('Pin')
        expect(name(category, '1.0', '2')).toBe(loadAllAccessory ? 'Pin' : undefined)
        expect(name(category, ' +001 ', '0')).toBe(
          loadAllAccessory || category === 123 || (category === 122 && loadHeadAccessory)
            ? 'Pin'
            : undefined,
        )
        expect(name(category, '0', '1')).toBe(
          loadAllAccessory || category === 122 ? 'Pin' : undefined,
        )
      }
    }
  }
  expect(wardrobeModelName(123, ['Kind', 'Kind'], ['1', '0'], 'Pin', 'low')).toBeUndefined()
  expect(wardrobeModelName(123, [], [], 'Pin', 'low')).toBeUndefined()
})

it('appends a literal suffix for each clothing category and patches only one terminal suffix', () => {
  for (const category of [105, 106, 107, 108, 109, 110, 111, 112, 200, 201, 202, 210, 211, 212]) {
    expect(wardrobeModelName(category, [], [], 'A_low', 'low')).toBe('A_low_low')
    expect(wardrobeModelName(category, [], [], 'A_low', 'low', undefined, true)).toBe('A_low')
    expect(wardrobeModelName(category, [], [], 'A_low', 'high', undefined, true)).toBe('A')
    expect(wardrobeModelName(category, [], [], 'A_LOW', 'high', undefined, true)).toBe('A_LOW')
    expect(wardrobeModelName(category, [], [], 'a/B.prefab', 'low')).toBe('a/B.prefab_low')
  }
})

it('selects the bundle skin path by category and exact registered accessory parent', () => {
  for (const category of [105, 106, 107, 108, 109, 110, 111, 112, 200, 201, 202, 210, 211, 212])
    expect(wardrobeWeightTarget(category, ['Parent'], ['null'])).toBe('body')
  for (let category = 121; category <= 130; category++) {
    expect(wardrobeWeightTarget(category, ['Parent'], ['null'])).toBe('head')
    expect(wardrobeWeightTarget(category, [], [])).toBe('local')
    for (const value of ['Null', 'null ', '', 'Face', '0'])
      expect(wardrobeWeightTarget(category, ['Parent'], [value])).toBe('local')
  }
  expect(() => wardrobeWeightTarget(430, [], [])).toThrow('category')
})
