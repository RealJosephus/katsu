import { expect, it } from 'vitest'
import type { EyePattern } from '../../src/formats/kk/eyePatterns'
import { bindMakerEyes, eyeTransform } from '../../src/scene/makerEyes'

const meshes = [
  'body',
  'cf_O_gag_eye_02',
  'cf_Ohitomi_L02',
  'cf_O_eyeline',
  'cf_Ohitomi_R',
  'cf_O_gag_eye_01',
  'cf_Ohitomi_L',
  'cf_O_gag_eye_00',
  'cf_O_eyeline_low',
  'cf_Ohitomi_R02',
].map((name) => ({ name }))
const normal: EyePattern = { id: 0, morph: 0, showBase: true, showIris: true }
const special = {
  slot: 2,
  texture: { name: 'Grid', archive: 'chara/mt_eye_00.unity3d' },
  sizeSpeed: 0,
  sizeWidth: 0,
  angleSpeed: 0,
  sway: 0,
  tiles: [1, 6, 1],
}
const additive = { ...normal, id: 27, morph: 10, special }
const replace = {
  id: 21,
  morph: 21,
  showBase: false,
  showIris: false,
  special: { ...special, slot: 0, tiles: [1, 1, 1] },
}

it('keeps menu IDs separate from morph targets and addresses reordered renderer slots', () => {
  const rig = bindMakerEyes(meshes, [replace, normal, additive])
  expect(rig.select(0).hidden).toEqual(new Set([1, 5, 7]))
  expect(rig.select(21)).toEqual({
    pattern: replace,
    hidden: new Set([1, 2, 3, 4, 5, 6, 8, 9]),
    specialSlot: 7,
    animated: false,
  })
  expect(rig.select(27)).toEqual({
    pattern: additive,
    hidden: new Set([5, 7]),
    specialSlot: 1,
    animated: true,
  })
  expect(rig.select(0).pattern.morph).toBe(0)
  expect(() => rig.select(10)).toThrow(/Missing/)
  expect(() => bindMakerEyes([...meshes, meshes[1]!], [normal])).toThrow(/renderer/)
  expect(() => bindMakerEyes(meshes.slice(0, -1), [normal])).toThrow(/renderer/)
  expect(() => bindMakerEyes(meshes, [normal, normal])).toThrow(/Duplicate/)
  expect(() => bindMakerEyes(meshes, [{ ...replace, special: { ...special, slot: 3 } }])).toThrow(
    /animation/,
  )
  expect(() => bindMakerEyes(meshes, [{ ...replace, special: { ...special, sway: 2 } }])).toThrow(
    /animation/,
  )
})

it('rotates about the center, pulses and advances a bottom-up atlas on shader time', () => {
  const spin = { ...replace.special, angleSpeed: -0.5 }
  const beat = { ...replace.special, sizeSpeed: 0.5, sizeWidth: 0.03 }
  expect(eyeTransform(spin, 0.5)).toEqual([expect.closeTo(0, 6), expect.closeTo(1, 6), 1, 0])
  expect(eyeTransform(beat, Math.PI / 10)[0]).toBeCloseTo(1.12, 6)
  expect(eyeTransform(beat, (3 * Math.PI) / 10)[0]).toBeCloseTo(1, 6)
  for (const [clock, frame] of [
    [0, 0],
    [0.08, 0],
    [0.09, 1],
    [0.89, 5],
    [0.93, 0],
    [9.367578, 2],
  ] as const)
    expect(eyeTransform(special, clock).slice(2)).toEqual([1 / 6, frame / 6])
  expect(() => eyeTransform(spin, NaN)).toThrow(/clock/)
})

it('requires matching materials for every live foreground renderer and front hair', () => {
  const full = [...meshes, { name: 'cf_O_mayuge' }, { name: 'fringe' }]
  const eyes = bindMakerEyes(full, [normal])
  const layers = [
    [],
    [{ layer: 'special' }],
    [{ layer: 'iris' }],
    [{ layer: 'eyeline' }],
    [{ layer: 'sclera' }],
    [{ layer: 'special' }],
    [{ layer: 'sclera' }],
    [{ layer: 'special' }],
    [{ layer: 'eyeline' }],
    [{ layer: 'iris' }],
    [{ layer: 'brow' }],
    [{ layer: 'frontHair' }],
  ] as const
  eyes.checkForeground(layers)
  const shadow = { layer: 'eyelineShadow' } as const
  const paired = [...layers[3], shadow]
  eyes.checkForeground(layers.map((x, i) => (i === 3 ? paired : x)))
  for (const index of [0, 4, 8, 10])
    expect(() =>
      eyes.checkForeground(layers.map((x, i) => (i === index ? [...x, shadow] : x))),
    ).toThrow()
  expect(() =>
    eyes.checkForeground(layers.map((x, i) => (i === 3 ? paired.toReversed() : x))),
  ).toThrow(/Unbound/)
  expect(() => eyes.checkForeground(layers.slice(0, -1))).toThrow(/Incomplete/)
  expect(() => eyes.checkForeground(layers.map((x, i) => (i === 11 ? [] : x)))).toThrow(
    /Incomplete/,
  )
  expect(() => eyes.checkForeground(layers.map((x, i) => (i === 1 ? layers[3] : x)))).toThrow(
    /Unbound/,
  )
  expect(() => eyes.checkForeground(layers.map((x, i) => (i === 0 ? layers[2] : x)))).toThrow(
    /Unexpected/,
  )
  expect(() => bindMakerEyes(meshes, [normal]).checkForeground(layers)).toThrow(/renderer/)
})
