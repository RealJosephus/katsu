import { expect, it } from 'vitest'
import { createMakerPose } from '../../src/scene/makerPose'
import { makerShapeFixture } from '../fixtures/makerBody'

const f = Math.fround
it('mirrors hip and shoulder centers and uses the original radii for each hit volume', () => {
  const { nodes, body, curves, values, constant, transform } = makerShapeFixture()
  constant('hit_siri_shape1', 0, 0.5)
  constant('hit_siri_shape2', 0, 0.25)
  constant('hit_siri_shape3', 1, 0.125)
  constant('hit_siri_shape4', 0, -0.25)
  constant('hit_siri_shape5', 0, 0.25)
  constant('hit_siri_shape6', 2, -0.125)
  constant('hit_siri_shape6', 6, 2)
  constant('hit_siri_shape6', 7, 3)
  constant('hit_siri_shape6', 8, 4)
  constant('hit_shoulder_shape1', 0, 0.375)
  constant('hit_shoulder_shape2', 1, -0.25)
  constant('hit_shoulder_shape3', 0, 0.125)
  constant('hit_arm_shape2', 7, 2)
  constant('hit_arm_shape4', 8, 0.5)
  const pose = createMakerPose(nodes, curves, [], { body, sex: 1 })
  const { local } = pose(values)
  for (const [side, sign] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const hip = transform(local, 'hit_siri_' + side)
    expect(hip.slice(0, 3)).toEqual([0.75 * sign, 0.125, -0.125])
    expect(hip.slice(7)).toEqual([f(1.055) * 2, 2.5, 4])
    expect(transform(local, 'hit_shoulder_' + side).slice(0, 3)).toEqual([0.5 * sign, -0.25, 0])
    expect(transform(local, 'hit_arm_' + side).slice(7)).toEqual([1, f(1.055) * 2, f(1.055) * 0.5])
  }
})

it('preserves unowned axes and combines height and depth on single torso targets', () => {
  const { nodes, body, curves, values, constant, transform } = makerShapeFixture()
  nodes[body.nodes.get('cf_hit_waist_L')!]!.local[0] = 4
  nodes[body.nodes.get('cf_hit_spine01')!]!.local.set([1, 2, 3, 0, 1, 0, 0])
  constant('hit_spinety_shape', 1, 0.25)
  constant('hit_waist_shape1', 6, 2)
  constant('hit_waist_shape1', 7, 5)
  constant('hit_waist_shape2', 6, 0.75)
  constant('hit_waist_shape3', 2, 0.125)
  constant('hit_waist_shape3', 8, 1.5)
  constant('hit_berry_shape', 1, -0.25)
  constant('hit_berry_shape2', 2, 0.5)
  constant('hit_spine02_shape1', 1, 0.125)
  constant('hit_spine02_shape3', 1, 0.25)
  constant('hit_spine01_shape2', 2, 0.25)
  const pose = createMakerPose(nodes, curves, [], { body, sex: 0 })
  const { local } = pose(values)
  const waist = transform(local, 'hit_waist_L')
  expect(waist.slice(0, 3)).toEqual([4, 0.25, 0.125])
  expect(waist.slice(7)).toEqual([f(1.5 * f(1.055)), 1.875, 4.5])
  expect(transform(local, 'hit_berry').slice(0, 3)).toEqual([0, 0.25, 0.5])
  expect(transform(local, 'hit_spine02_L')[1]).toBe(0.375)
  expect(transform(local, 'hit_spine01').slice(0, 7)).toEqual([1, 2, 0.25, 0, 1, 0, 0])
  values[0] = 1
  expect(transform(pose(values).local, 'hit_waist_L')[8]).toBe(3)
})
