import { expect, it } from 'vitest'
import { createMakerPose } from '../../src/scene/makerPose'
import { makerShapeFixture } from '../fixtures/makerBody'

const f = Math.fround
it('shares depth correction but applies separate position and yaw', () => {
  const { nodes, body, curves, values, constant, transform } = makerShapeFixture()
  constant('bust_ty', 1, 0.5)
  constant('bust_ty', 2, 0.25)
  constant('bust_L_ry', 2, 0.125)
  constant('bust_L_ry', 4, 15)
  constant('bust_R_ry', 4, 25)
  constant('bust01_size', 4, 5)
  constant('bust_L_tx', 0, 0.25)
  constant('bust_R_tx', 0, -0.5)
  constant('bust01_shape1', 0, 0.125)
  constant('bust01_shape1', 4, 30)
  constant('bust_tz', 2, 0.5)
  constant('bust_tz', 6, 2)
  constant('bust_tz', 7, 3)
  constant('bust_tz', 8, 4)
  constant('hit_bust_shape1', 0, 0.25)
  constant('hit_bust_shape2', 6, 0.75)
  const pose = createMakerPose(nodes, curves, [], { body, sex: 1 })
  const { local } = pose(values)
  for (const [side, sign] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const read = (name: string) => transform(local, name + '_' + side)
    expect(read('s_bust00').slice(0, 3)).toEqual([0, 0.5, 0.375])
    expect(read('d_bust01')[0]).toBe(sign === 1 ? 0.25 : -0.5)
    expect(read('d_bust01')[4]).toBeCloseTo(Math.sin(Math.PI / 18), 12)
    expect(read('d_bust02')[2]).toBe(0.5)
    expect(read('d_bust03')[2]).toBe(0.25)
    expect(read('s_bust01')[0]).toBe(sign * 0.125)
    expect(read('s_bust01')[4]).toBeCloseTo(sign * Math.sin(Math.PI / 12), 12)
    expect(read('s_bust01').slice(7)).toEqual([1, 1, 4])
    expect(read('s_bust02').slice(7)).toEqual([2, 3, 1])
    expect(read('s_bust03').slice(7)).toEqual([2, 3, 1])
    expect(read('hit_bust02')[0]).toBe(sign * 0.25)
    expect(read('hit_bust02').slice(7)).toEqual([0.75, 0.75, 0.75])
  }
})

it('compensates nested scales on the attachment branch and rejects singular inputs', () => {
  const { nodes, body, curves, values, constant, transform } = makerShapeFixture()
  constant('bnip01', 6, 2)
  constant('bnip01', 7, 4)
  constant('bnip01', 8, 8)
  constant('bnip02_size', 7, 2)
  constant('bnip02_size', 8, 4)
  constant('bnip02', 6, 0.5)
  constant('bnip02', 7, 0.25)
  constant('bnip02', 8, 2)
  constant('bnip015_size', 6, 2)
  constant('bnip015_size', 7, 0.5)
  constant('bnip015_size', 8, 1.5)
  constant('bnipacc_size', 6, 1.5)
  constant('bnipacc_stand', 2, 0.125)
  const { local } = createMakerPose(nodes, curves, [], { body, sex: 0 })(values)
  for (const side of ['L', 'R']) {
    const read = (name: string) => transform(local, name + '_' + side)
    expect(read('s_bnip025').slice(7)).toEqual([f(0.6), f(0.6), 0.125])
    expect(read('s_bnip015').slice(7)).toEqual([f(1.1), f(1.1), f(3.1)])
    expect(read('s_bnip02').slice(7)).toEqual([0.5, 0.5, 8])
    expect(read('s_bnipacc').slice(7)).toEqual([3, 2, 0.125])
    expect(read('s_bnipacc')[2]).toBe(0.125)
  }
  constant('bnip02', 8, 0)
  const invalid = createMakerPose(nodes, curves, [], { body, sex: 0 })
  expect(() => invalid(values)).toThrow('Non-finite Maker body scale')
})
