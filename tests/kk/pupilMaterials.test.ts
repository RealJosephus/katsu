import { expect, it } from 'vitest'
import { makerPupils } from '../../src/scene/makerPupils'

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
