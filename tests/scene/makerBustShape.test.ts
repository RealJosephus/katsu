import { expect, it } from 'vitest'
import {
  makerBustAfterEdit,
  makerLoadedBustMask,
  type MakerBustMask,
} from '../../src/scene/makerBustShape'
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
  // The Transform stores a single-precision quaternion before the final
  // pose normalization. Use the two native yaw pairs at 20 and 30 degrees.
  function expectYaw(bone: number[], y: number, w: number) {
    const length = Math.hypot(f(y), f(w))
    expect(bone[4]).toBeCloseTo(f(y) / length, 12)
    expect(bone[6]).toBeCloseTo(f(w) / length, 12)
  }
  for (const [side, sign] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const read = (name: string) => transform(local, name + '_' + side)
    expect(read('s_bust00').slice(0, 3)).toEqual([0, 0.5, 0.375])
    expect(read('d_bust01')[0]).toBe(sign === 1 ? 0.25 : -0.5)
    expectYaw(read('d_bust01'), 0.1736482, 0.9848078)
    expect(read('d_bust02')[2]).toBe(0.5)
    expect(read('d_bust03')[2]).toBe(0.25)
    expect(read('s_bust01')[0]).toBe(sign * 0.125)
    expectYaw(read('s_bust01'), sign * 0.258819073, 0.9659259)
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

it('samples active masks without overwriting card values or advancing on redraw', () => {
  const { nodes, body, curves, values, transform } = makerShapeFixture()
  for (const [name, axis] of [
    ['bust_L_tx', 0],
    ['bust_R_tx', 0],
    ['bnip01', 2],
    ['bnipacc_stand', 2],
  ] as const) {
    const row = curves.body.tracks.get('cf_a_' + name)!
    for (let i = 0; i < 25; i++) row[i * 9 + axis] = i / 24
  }
  values[7] = 0.125
  values[11] = 0.75
  values[13] = 0.25
  const original = values.slice()
  const status = { left: 4 | 64, right: 256, standRate: 0.5 }
  const bind = (bustMask: MakerBustMask) =>
    createMakerPose(nodes, curves, [], { body, sex: 1, bustMask })
  const side = (local: Float64Array, tag: string) => [
    transform(local, 'd_bust01_' + tag)[0],
    transform(local, 'd_bnip01_' + tag)[2],
    transform(local, 's_bnipacc_' + tag)[2],
  ]
  const loaded = bind(makerLoadedBustMask(status))(values)
  for (const tag of ['L', 'R']) expect(side(loaded.local, tag)).toEqual([0.125, 0.75, 0.625])
  const active = bind(status)
  for (let i = 0; i < 2; i++) {
    const { local } = active(values)
    expect(side(local, 'L')).toEqual([0.5, 0, 0.625])
    expect(side(local, 'R')).toEqual([0.125, 0.75, 0.5])
  }
  const ordinary = makerBustAfterEdit(status, [16])
  expect(ordinary).toEqual({ left: 256, right: 256, standRate: 0.5 })
  const next = bind(ordinary)(values)
  for (const tag of ['L', 'R']) expect(side(next.local, tag)).toEqual([0.125, 0.75, 0.5])
  expect(makerBustAfterEdit(ordinary, [13])).toEqual(makerLoadedBustMask(status))
  expect(values).toEqual(original)
})

it('only replaces sources touched by a subsequent body update', () => {
  const active = { left: 0, right: 511, standRate: 0.25 }
  expect(makerBustAfterEdit(active, [])).toEqual({ ...active, left: 511 })
  expect(makerBustAfterEdit(active, [0, 4, 5, 11, 13, 14, 43])).toEqual({
    left: 190,
    right: 190,
    standRate: 0.25,
  })
  for (const invalid of [-1, 44, 5.5, NaN])
    expect(() => makerBustAfterEdit(active, [invalid])).toThrow()
  const { nodes, body, curves } = makerShapeFixture()
  for (const bustMask of [
    { ...active, left: 512 },
    { ...active, right: -1 },
    { ...active, standRate: NaN },
  ]) {
    expect(() => createMakerPose(nodes, curves, [], { body, sex: 0, bustMask })).toThrow(
      'Invalid Maker bust mask',
    )
  }
})
