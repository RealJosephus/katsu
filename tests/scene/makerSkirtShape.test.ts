import { expect, it } from 'vitest'
import { createMakerPose } from '../../src/scene/makerPose'
import { makerShapeFixture } from '../fixtures/makerBody'

it('positions all eight skirt anchors and blends signed thigh angles for diagonals', () => {
  const { nodes, body, curves, values, constant, transform } = makerShapeFixture()
  constant('sk_berry', 0, 0.5)
  constant('sk_berry', 2, 1)
  constant('sk_siri', 0, 0.25)
  constant('sk_siri', 2, 2)
  constant('sk_siri', 3, 9)
  constant('sk_thigh01_sx', 3, 20)
  constant('sk_thigh01_sz', 3, 350)
  for (let i = 0; i < 8; i++) nodes[body.nodes.get('cf_d_sk_0' + i + '_00')!]!.local[1] = 0.125
  const pose = createMakerPose(nodes, curves, [], { body, sex: 1 })
  const { local } = pose(values)
  expect(transform(local, 'd_sk_top').slice(7)).toEqual([Math.fround(1.055), 1.25, 2])
  const x = [0, -0.25, -0.375, 0.25, 0, -0.25, 0.375, 0.25]
  const z = [1, 1, 0, 2, 2, 2, 0, 1]
  const tilt = [-10, 6, 20, 15, -1, 15, 20, 6]
  for (let i = 0; i < 8; i++) {
    const anchor = transform(local, 'd_sk_0' + i + '_00')
    expect(anchor.slice(0, 3)).toEqual([x[i], 0.125, z[i]])
    expect(anchor[3]).toBeCloseTo(Math.sin((tilt[i]! * Math.PI) / 360), 10)
    expect(anchor[6]).toBeCloseTo(Math.cos((tilt[i]! * Math.PI) / 360), 10)
  }
})

it('recomposes only shared axes when the last waist writer changes at the same values', () => {
  const { nodes, body, curves, values, constant, transform } = makerShapeFixture()
  for (const slot of [1, 3, 5, 7]) {
    const name = 'sk_0' + slot + '_00'
    const keys = curves.body.tracks.get('cf_a_' + name)!
    for (let i = 0; i < 25; i++) {
      keys[i * 9] = i
      keys[i * 9 + 2] = 2 * i
      keys[i * 9 + 3] = i
    }
    constant('sk_0' + slot + '_01', 5, 4)
  }
  values[22] = 0.25
  values[23] = 0.75
  const pose = createMakerPose(nodes, curves, [], { body, sex: 0 })
  const first = pose(values, false).local
  const second = pose(values, true).local
  for (const slot of [1, 3, 5, 7]) {
    const name = 'd_sk_0' + slot + '_00'
    const a = transform(first, name),
      b = transform(second, name)
    expect(a.slice(0, 3)).toEqual([6, 0, 36])
    expect(b.slice(0, 3)).toEqual([6, 0, 12])
    expect(a[3]).toBeCloseTo(Math.sin((11 * Math.PI) / 180), 10)
    expect(b[3]).toBeCloseTo(Math.sin((5 * Math.PI) / 180), 10)
  }
  expect(pose(values, false).local).toEqual(first)
})
