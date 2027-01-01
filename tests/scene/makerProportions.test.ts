import { expect, it } from 'vitest'
import { createMakerPose } from '../../src/scene/makerPose'
import { shapeSampler } from '../../src/scene/shapeCurves'
import { makerShapeFixture } from '../fixtures/makerBody'

const f = Math.fround
const identity = Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1)
it('samples the original height, hand, head and neck tracks before building world transforms', () => {
  const { nodes, body, curves, values } = makerShapeFixture()
  for (const sex of [0, 1] as const) {
    const pose = createMakerPose(nodes, curves, [], { body, sex })
    const first = pose(values)
    const { local, world } = first
    const factor = sex === 0 ? f(0.91) : 1
    const scale = (slot: number) => Array.from(local.slice(slot * 10 + 7, slot * 10 + 10))
    expect(scale(0)).toEqual([1.25, 2, 3])
    expect(scale(1)).toEqual([f(1.055), 1.25, 2])
    expect(scale(4)).toEqual(scale(1))
    expect(scale(nodes.length - 1)).toEqual([1, 1, 1])
    // A single-precision key cursor lands exactly on frame one.
    const head = f(0.75 * f(1.055) * factor)
    expect(scale(2)).toEqual([head, f(1.25 * factor), f(f(1 + 1 / 24) * 2 * factor)])
    expect(world[2]![0]).toBe(head * 1.25)
    expect(Array.from(local.slice(30, 37))).toEqual([1, 0, 0.75, 0, 0, 0, 1])
    expect(scale(3)).toEqual([f(1.5 * f(1.055) * factor), 1, f(0.625 * 2 * factor)])
    const extended = values.slice()
    extended.set([1.25, -0.25, -0.25, 1.25])
    const after = pose(extended)
    expect(after.local[7]).toBe(2.25)
    expect(after.local[27]).toBe(f(4 * f(1.055) * factor))
    expect(after.local[32]).toBe(1.25)
    expect(after.local[37]).toBe(f(0.75 * f(1.055) * factor))
    expect(pose(values)).toEqual(first)
  }
})

it('restores the pelvis depth and asymmetric shoulder offsets while preserving other axes', () => {
  const { nodes, body, curves, values } = makerShapeFixture()
  const slots = ['cf_d_kokan', 'cf_d_shoulder_L', 'cf_d_shoulder_R'].map((name) =>
    body.nodes.get(name)!,
  )
  for (const i of slots) nodes[i]!.local.set([10, 20, 30])
  const pose = createMakerPose(nodes, curves, [], { body, sex: 0 })
  const positions = () => {
    const { local } = pose(values)
    return slots.map((i) => Array.from(local.slice(i * 10, i * 10 + 3)))
  }
  values[25] = 0.75
  const first = positions()
  expect(first).toEqual([
    [10, 20, 0.375],
    [f(-0.01563369), 20, 30],
    [f(0.01560147), 20, 30],
  ])
  values[25] = -0.25
  expect(positions()[0]).toEqual([10, 20, -0.125])
  values[25] = 0.75
  expect(positions()).toEqual(first)
})

it('combines height, girth, waist and side-specific tracks without overwriting unowned axes', () => {
  const { nodes, body, curves, values, constant } = makerShapeFixture()
  constant('spine01', 1, 0.25)
  constant('berry', 1, 0.125)
  constant('berry', 3, 60)
  constant('berry', 6, 1.5)
  constant('waist01', 8, 2)
  constant('waist02', 2, 0.75)
  constant('waist02', 6, 1.25)
  constant('waist02', 8, 1.5)
  constant('siri', 2, 0.125)
  constant('shoulder_L_aid03', 0, 0.25)
  constant('shoulder_R_aid03', 0, -0.5)
  constant('shoulder', 7, 2)
  constant('arm03_blend01', 7, 1.5)
  constant('arm03_blend02', 7, 0.5)
  constant('farm02_blend01', 8, 1.5)
  constant('farm02_blend03', 8, 0.75)
  constant('thigh01_L', 0, -0.125)
  constant('thigh01_L_aid', 0, 0.5)
  constant('thigh02_R_blend01', 8, 1.5)
  constant('thigh02_R_blend03', 8, 1.25)
  constant('leg01_L', 8, 0.5)
  constant('leg03', 8, 0.5)
  const index = (name: string) => body.nodes.get('cf_s_' + name)!
  nodes[index('thigh01_L')]!.local[1] = 7
  const pose = createMakerPose(nodes, curves, [], { body, sex: 1 })
  const { local } = pose(values)
  const at = (name: string, k: number) => local[index(name) * 10 + k]
  expect(at('spine01', 1)).toBe(0.375)
  expect(at('spine01', 7)).toBe(f(1.5 * f(1.055)))
  expect(at('spine01', 3)).toBeCloseTo(0.5, 12)
  expect(at('waist01', 3)).toBe(at('spine01', 3))
  expect(at('waist01', 9)).toBe(4)
  expect(at('siri_L', 2)).toBe(f(0.125 + 0.75 * f(0.3)))
  expect(at('siri_L', 7)).toBe(1.125)
  expect(at('siri_R', 9)).toBe(1.75)
  expect(at('shoulder02_L', 0)).toBe(0.25)
  expect(at('shoulder02_R', 0)).toBe(-0.5)
  expect(at('arm01_R', 8)).toBe(2.5)
  expect(at('arm03_L', 8)).toBe(0.9375)
  expect(at('forearm02_R', 9)).toBe(2.25)
  expect(at('thigh01_L', 0)).toBe(0.375)
  expect(at('thigh01_L', 1)).toBe(7)
  expect(at('thigh01_R', 0)).toBe(0)
  expect(at('thigh02_R', 9)).toBe(3.75)
  expect(at('leg01_L', 9)).toBe(1)
  expect(at('leg03_L', 9)).toBe(0.5)
  expect(at('leg03_R', 9)).toBe(0.5)
  const other = values.slice()
  other[0] = 1
  expect(pose(other).local[10 * index('arm03_L') + 8]).toBe(1.5)
  expect(pose(values).local).toEqual(local)
})

it('keeps native angle wrapping and extended controls on their original float boundaries', () => {
  const { curves, values } = makerShapeFixture()
  const rotation = curves.body.tracks.get('cf_a_berry')!
  rotation[3] = 359
  rotation[9 * 24 + 3] = 4
  rotation[9 * 3 + 3] = 1.7
  rotation[9 * 4 + 3] = 1.4
  const position = curves.body.tracks.get('cf_a_spine01')!
  position[1] = 0.032
  position[9 * 24 + 1] = -0.002
  const hip = curves.body.tracks.get('cf_a_siri')!
  hip[3] = 2
  hip[9 * 24 + 3] = 10
  const sample = shapeSampler(curves.body, 'single')
  values[21] = 3.375 / 24
  expect(sample(values).get('cf_a_berry')![3]).toBe(1.5875046253204346)
  values[21] = 1.115
  values[20] = 1.25
  values[27] = 1.12345
  const high = sample(values)
  expect(high.get('cf_a_berry')![3]).toBe(4.574999809265137)
  expect(high.get('cf_a_spine01')![1]).toBe(-0.010500002652406693)
  expect(high.get('cf_a_siri')![3]).toBe(-33.45441436767578)
  values[21] = -0.25
  values[27] = -0.25
  const low = sample(values)
  expect(low.get('cf_a_berry')![3]).toBe(357.75)
  expect(low.get('cf_a_siri')![3]).toBe(90)
})

it('retains the endpoint representation for held angles and rounds the extrapolated delta', () => {
  const { curves, values } = makerShapeFixture()
  function endpoints(name: string, axis: number, a: number, b: number) {
    const keys = curves.body.tracks.get('cf_a_' + name)!
    keys[axis] = a
    keys[24 * 9 + axis] = b
  }
  endpoints('thigh01_L', 5, 355, 5)
  endpoints('thigh01_R', 3, 5, 355)
  endpoints('berry', 3, 4, 358)
  const sample = shapeSampler(curves.body, 'single')
  values[28] = 1.25
  values[29] = 1.25
  values[21] = -0.108
  const high = sample(values)
  expect(high.get('cf_a_thigh01_L')![5]).toBe(5)
  expect(high.get('cf_a_thigh01_R')![3]).toBe(355)
  expect(high.get('cf_a_berry')![3]).toBe(4.6479997634887695)
  values[28] = -0.25
  values[29] = -0.25
  endpoints('berry', 3, 356, 7)
  values[21] = 1.205
  const low = sample(values)
  expect(low.get('cf_a_thigh01_L')![5]).toBe(355)
  expect(low.get('cf_a_thigh01_R')![3]).toBe(5)
  expect(low.get('cf_a_berry')![3]).toBe(9.255001068115234)
})

it('rejects incomplete or mismatched body targets before evaluating a pose', () => {
  const { nodes, body, curves, bindings } = makerShapeFixture()
  const profile = { body, sex: 1 as const }
  const joint = body.nodes.get('cf_s_arm03_L')!
  const copy = nodes.slice()
  copy[joint] = { ...copy[joint]!, name: 'cf_s_arm03_R' }
  expect(() => createMakerPose(copy, curves, [], profile)).toThrow('joint')
  bindings.splice(
    bindings.findIndex((b) => b.name === 'cf_a_leg02_R'),
    1,
  )
  expect(() => createMakerPose(nodes, curves, [], profile)).toThrow('track')
})

it('rejects mismatched bone lists, calibration overlaps and invalid control masks', () => {
  const { nodes, body, curves, bindings } = makerShapeFixture()
  const profile = { body, sex: 1 as const }
  expect(() =>
    createMakerPose(nodes, curves, [], { ...profile, body: { ...body, kind: 'head' } }),
  ).toThrow('source')
  const short = { ...body, nodeCount: 4 }
  expect(() => createMakerPose(nodes, curves, [], { ...profile, body: short })).toThrow('joint')
  const samples = Float32Array.from({ length: 270 }, (_, i) => identity[i % 10]!)
  expect(() =>
    createMakerPose(
      nodes,
      curves,
      [{ name: 'cf_s_head', control: 1, neutral: identity, samples }],
      profile,
    ),
  ).toThrow('Duplicate Maker proportion')
  bindings.push({ ...bindings[2]!, control: 5 })
  expect(() => createMakerPose(nodes, curves, [], profile)).toThrow('track')
  bindings.pop()
  bindings[4] = { ...bindings[4]!, axes: [2, 7] }
  expect(() => createMakerPose(nodes, curves, [], profile)).toThrow('track')
})
