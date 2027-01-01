import { expect, it } from 'vitest'
import { makerRimColor } from '../../src/scene/makerHair'

it('takes the rim hue from the unadjusted ambient shadow', () => {
  expect(makerRimColor([0.75, 0.25, 0.25, 0.8])).toEqual([0.66, 0.33, 0.33])
  expect(makerRimColor([0, 1, 0, -0.5])).toEqual([0.33, 0.66, 0.33])
  expect(makerRimColor([0, 0, 1, 0])).toEqual([0.33, 0.33, 0.66])
  const cool = makerRimColor([0.1, 0.3, 0.5, 0.25])
  expect(cool[1]).toBeCloseTo(0.495, 6)
  expect(cool).toEqual(makerRimColor([0.1, 0.3, 0.5, -0.5]))
  expect(makerRimColor([0.5, 0, 0.25, 1])[2]).toBeCloseTo(0.495, 6)
})
