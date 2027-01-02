import { expect, it } from 'vitest'
import { makerBodySource, bodyPaintPlacement, type BodyLayers } from '../../src/scene/makerBodyBase'

const unit = [1, 1, 0, 0] as const
const linear = {
  width: 1,
  height: 1,
  pixels: Uint8Array.of(0, 0, 0, 255),
  format: 'rgba8',
  repeat: true,
  srgb: false,
} as const
const paint = { ...linear, srgb: true }
const template = {
  main: unit,
  mask: unit,
  paintMask: { image: paint, scaleOffset: unit },
  paints: [unit, [2, 1, 0, 0.25]],
  tan: [1, 1, 0.5, 0],
} as const
const base = { sex: 1, main: linear, mask: { ...linear } }
const colors = {
  skinMainColor: [1, 0.5, 0.25, 0.75],
  skinSubColor: [0.25, 1, 0.125, 0.875],
  nailColor: [1, 0, 1, 1],
  sunburnColor: [0.25, 0.75, 0.5, 0.375],
} as const
const layout = {
  id: 2,
  label: 'Position',
  thumbnail: { archive: 'a', name: 'b' },
  initial: [0, 0, 0, 0],
  center: [0.25, -0.5, -4],
  radius: [0.125, 0.25, 2],
} as const
const layers: BodyLayers = {
  body: {
    sex: 1,
    paintId: [7, 7],
    paintLayoutId: [2, 5],
    paintLayout: [
      [0.25, 0.75, 0, 0.125],
      [0.5, 0.5, 0.75, 1],
    ],
    paintColor: [colors.skinMainColor, colors.nailColor],
    sunburnId: 1,
    nipId: 0,
    nipColor: unit,
    nipGlossPower: 1,
    underhairId: 0,
    underhairColor: unit,
    nailGlossPower: 0,
    liquid: [0, 0, 0, 0],
  },
  layouts: [layout, { ...layout, id: 5, center: [0.125, 0, -3] }],
  textures: { paints: [paint, paint], tan: linear, nipple: linear, underhair: null },
}

it('keeps independent transforms and tints when both paints share an image', () => {
  const result = makerBodySource(template, base, layers, colors)
  expect(result.kind).toBe('body')
  expect(result.size).toBe(2048)
  expect(result.mask?.image).toBe(base.mask)
  expect(result.paintMask).toBe(template.paintMask)
  expect(result.primary).toBe(colors.skinMainColor)
  expect(result.secondary).toBe(colors.skinSubColor)
  expect(result.tanColor).toBe(colors.sunburnColor)
  expect(result.nailColor).toBe(colors.nailColor)
  expect(result.tan).toEqual({ image: linear, scaleOffset: template.tan })
  const [a, b] = result.paints
  expect(a!.placement).toEqual([0.3125, -0.625, -1, -5.5])
  expect(a!.color[1]).toBeCloseTo(0.214041, 6)
  expect(a!.color[3]).toBe(0.75)
  expect(b).toEqual({
    image: paint,
    placement: [0.125, 0, 0.5, -1],
    scaleOffset: template.paints[1],
    color: colors.nailColor,
  })
  expect(bodyPaintPlacement(layout, [-1, 2, 3, -4])).toEqual([0.375, -0.75, 1, -6])
})

it('preserves empty slots and rejects stale images, profiles and placement rows', () => {
  const { body, textures } = layers
  const empty: BodyLayers = {
    ...layers,
    body: { ...body, paintId: [0, 7], sunburnId: 0 },
    textures: { ...textures, paints: [null, paint], tan: null },
  }
  const build = (selection: BodyLayers) => makerBodySource(template, base, selection, colors)
  const result = build(empty)
  expect(result.paints[0]).toBeUndefined()
  expect(result.paints[1]?.scaleOffset).toBe(template.paints[1])
  expect(result.tan).toBeUndefined()
  expect(() => build({ ...layers, body: { ...body, sex: 0 } })).toThrow('body base')
  expect(() => build({ ...layers, layouts: [layout, layout] })).toThrow('body paint')
  expect(() => build({ ...layers, textures: { ...textures, paints: [linear, paint] } })).toThrow(
    'body paint',
  )
  expect(() => build({ ...layers, textures: { ...textures, tan: null } })).toThrow('tan image')
  expect(() => build({ ...empty, textures: { ...textures, tan: null } })).toThrow('body paint')
})
