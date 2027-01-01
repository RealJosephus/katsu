import { expect, it } from 'vitest'
import {
  advancePupilShake,
  initialShake,
  makerPupils,
  makerIrisRotations,
} from '../../src/scene/makerPupils'
import { makerIrisSource } from '../../src/scene/makerIrisBase'

it('uses mirrored, clamped rotations and clamps only the two gradient placement controls', () => {
  expect(makerIrisRotations(0.5)).toEqual([0, 0])
  expect(makerIrisRotations(-1)).toEqual(makerIrisRotations(0))
  expect(makerIrisRotations(2)).toEqual(makerIrisRotations(1))
  expect(() => makerIrisRotations(Infinity)).toThrow('tilt')
  const main = {
    width: 1,
    height: 1,
    format: 'rgba8',
    pixels: Uint8Array.of(0, 0, 0, 255),
    srgb: false,
    repeat: true,
  } as const
  const images = { main, gradient: { ...main, srgb: true, repeat: false } }
  const eye = {
    id: 1,
    gradMaskId: 0,
    baseColor: [1, 0.5, 0, 0.25],
    subColor: [0, 1, 0, 0.75],
    gradOffsetY: 1.75,
    gradScale: -0.125,
    gradBlend: 1.25,
  } as const
  const src = makerIrisSource(images, eye)
  expect(src).toMatchObject({ offset: 0.5, scale: -1, blend: 1.25, secondary: eye.subColor })
  expect(src.primary[1]).toBeCloseTo(0.214041, 6)
  expect(src.primary[3]).toBe(0.25)
  expect(() => makerIrisSource(images, { ...eye, gradScale: NaN })).toThrow('gradient')
})

const standard = {
  'face.hlUpY': 0.25,
  'face.hlDownY': 0.75,
  'face.pupilX': 0.5,
  'face.pupilY': 0.5,
  'face.pupilWidth': 0.9,
  'face.pupilHeight': 0.9,
}
const rates = { left: 0.2, right: -0.7, vertical: 0.5 }

it('moves each iris from its own rate and offsets the highlights separately', () => {
  const [a, b] = makerPupils(standard, rates)
  for (const [index, eye] of [a, b].entries()) {
    for (const layer of [eye.base, eye.upper, eye.lower]) {
      expect(layer.slice(0, 2)).toEqual([1, 1])
      expect(layer[2]).toBeCloseTo(index === 0 ? 0 : -0.05, 6)
    }
    expect(eye.base[3]).toBeCloseTo(-0.05, 6)
    expect(eye.upper[3]).toBeCloseTo(0, 6)
    expect(eye.lower[3]).toBeCloseTo(-0.1, 6)
  }
})

it('normalizes the shifted vector before applying unequal gains and centering', () => {
  const [eye] = makerPupils(
    { ...standard, 'face.pupilWidth': 0.4, 'face.pupilY': 1 },
    { left: 0.95, right: -1, vertical: 0.5 },
  )
  // (0.75,1) becomes (0.6,0.8), with a horizontal gain of five.
  expect(eye.base[0]).toBeCloseTo(2, 6)
  expect(eye.base[1]).toBeCloseTo(1, 6)
  expect(eye.base[2]).toBeCloseTo(-0.2, 6)
  expect(eye.base[3]).toBeCloseTo(-0.08, 6)
})

it('saturates extended parameters at both interpolation stages', () => {
  const extended = makerPupils(
    { ...standard, 'face.pupilWidth': -1, 'face.pupilHeight': 2.7, 'face.hlDownY': -0.8 },
    rates,
  )
  expect(extended).toEqual(
    makerPupils(
      { ...standard, 'face.pupilWidth': 0, 'face.pupilHeight': 1, 'face.hlDownY': 0 },
      rates,
    ),
  )
  expect(extended[1].base[0]).toBeCloseTo(2.8, 6)
  expect(extended[1].base[1]).toBeCloseTo(0.8, 6)
  expect(extended[1].base[2]).toBeCloseTo(-1.15, 6)
  expect(extended[1].base[3]).toBeCloseTo(0.05, 6)
  expect(extended[1].lower[3]).toBeCloseTo(0.15, 6)
})

it('rejects invalid controller inputs', () => {
  expect(() => makerPupils({ ...standard, 'face.hlUpY': NaN }, rates)).toThrow()
  expect(() => makerPupils(standard, { ...rates, right: Infinity })).toThrow()
  expect(() =>
    makerPupils(standard, rates, [
      [1, Infinity],
      [1, 1],
    ]),
  ).toThrow(/scale/)
  expect(() => advancePupilShake(initialShake, true, -0.1)).toThrow(/interval/)
})

it('draws both highlights from the previous scale and updates the timer once per affected layer', () => {
  const sequence = [0.125, 0.75, 0.875, 0.5]
  const draw = () => sequence.shift()!
  const at = advancePupilShake(initialShake, true, 0.1, draw)
  expect(at.timer).toBe(Math.fround(0.3))
  const passed = advancePupilShake(at, true, 0.125, draw)
  expect(sequence).toHaveLength(4)
  expect(passed.scale).toBe(initialShake.scale)
  const next = advancePupilShake(passed, true, 0.0625, draw)
  expect(sequence).toHaveLength(0)
  expect(next).toEqual({ timer: 0.1875, scale: [1.875, 1.25] })
  const off = advancePupilShake(next, false, 0.25)
  expect(off).toEqual({ timer: 0.4375, scale: next.scale })
  expect(advancePupilShake(off, false, 0.0625)).toEqual({ timer: 0.0625, scale: next.scale })
})

it('scales and recenters each pair of highlights independently without changing the base iris', () => {
  const values = { ...standard, 'face.pupilWidth': 0.65, 'face.pupilHeight': 0.65 }
  const idle = makerPupils(values, rates)
  const eyes = makerPupils(values, rates, [
    [2, 1.5],
    [1, 1],
  ])
  expect(eyes.map((x) => x.base)).toEqual(idle.map((x) => x.base))
  expect(eyes[0].upper[0]).toBeCloseTo(2, 6)
  expect(eyes[0].upper[1]).toBeCloseTo(1.75, 6)
  expect(eyes[0].lower[3]).toBeCloseTo(-0.375 - 0.075 - 0.05, 6)
  expect(eyes[1].lower[2]).toBeCloseTo(-0.25 - 0.12, 6)
  expect(eyes[1].upper[3]).toBeCloseTo(-0.25 - 0.075 + 0.05, 6)
})

it('rounds the interpolated scale before centering each texture', () => {
  const values = { ...standard, 'face.pupilX': 0.25, 'face.hlUpY': 0.5, 'face.hlDownY': 0.5 }
  const [eye] = makerPupils(values, { left: 0, right: 0, vertical: 0 })
  const f = Math.fround
  const t = f(0.9)
  const scale = f((1 - t) * f(1.8) + t * f(-0.2))
  // The scale rounds away in 1 + scale but still affects the texture origin.
  expect(scale).toBeGreaterThan(0)
  expect(eye.base).toEqual([1, 1, -scale / 2, -scale / 2])
  expect(eye.upper).toEqual(eye.base)
  expect(eye.lower).toEqual(eye.base)
})
