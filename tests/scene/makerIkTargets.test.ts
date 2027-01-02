import { expect, it } from 'vitest'
import type { MakerMotionIk } from '../../src/assets/makerMotionIk'
import { bindMakerIkTargets, makerIkOffset } from '../../src/scene/makerIkTargets'
import { makerEuler, type MakerNode } from '../../src/scene/makerPose'

const trs = (x = 0, y = 0, z = 0) => Float32Array.of(x, y, z, 0, 0, 0, 1, 1, 1, 1)
const nodes: MakerNode[] = [{ name: 'p_cf_body_bone', parent: -1, local: trs() }]
const rig = { effectors: [] as string[], poles: [] as string[] }
for (let i = 0; i < 13; i++) {
  const name = 'Control' + i
  nodes.push({ name, parent: 0, local: trs() })
  const group = i < 9 ? rig.effectors : rig.poles
  group.push(name)
}
const basis = trs(2, 1, -1)
basis.set(makerEuler(0, 0, 90), 3)
basis.set([2, 4, 1], 7)
nodes.push(
  { name: 'Body', parent: 0, local: basis },
  { name: 'Socket', parent: 14, local: trs(1, 2, 0) },
)
const driver = {
  control: 22,
  small: Float32Array.of(-2, 3, 0, 350, 0, 0),
  large: Float32Array.of(3, 0, 0, 30, 0, 0),
}
const motion: MakerMotionIk = {
  name: 'Walk',
  parts: Array.from({ length: 4 }, () => ({
    target: 'Socket',
    pole: 'Body',
    position: 1,
    rotation: 0.5,
    bend: 1,
  })),
  corrections: new Map([
    [0, [driver]],
    [3, [{ ...driver, control: 23 }]],
  ]),
}
const values = new Float32Array(44).fill(0.5)
const local = () => Float64Array.from(nodes.flatMap((n) => [...n.local]))

it('clamps each side at the original endpoint and sums angular arcs before rotation', () => {
  const v = values.slice()
  const second = { ...driver, control: 23 }
  v[22] = -0.5
  v[23] = 1.25
  expect([...makerIkOffset([driver, second], v)]).toEqual([1, 3, 0, 380, 0, 0])
  v[22] = 0.25
  v[23] = 0.75
  expect([...makerIkOffset([driver, second], v)]).toEqual([0.5, 1.5, 0, 370, 0, 0])
  expect([...makerIkOffset([driver], values)]).toEqual([0, 0, 0, 0, 0, 0])
  v[22] = NaN
  expect(() => makerIkOffset([driver], v)).toThrow('control')
})

it('copies world targets with unscaled body-space offsets, independent pole slots and source-local rotation', () => {
  const apply = bindMakerIkTargets(nodes, rig, motion)
  const v = values.slice()
  v[22] = 1
  v[23] = 0
  const pose = local()
  const untouched = pose.slice()
  apply(pose, v)
  const check = (offset: number, expected: number[]) =>
    expected.forEach((value, i) => expect(pose[offset + i]).toBeCloseTo(value, 6))
  check(60, [-3, 3, -1, 0.1830127, 0.1830127, 0.6830127, 0.6830127])
  check(70, [-6, 3, -1, ...makerEuler(0, 0, 90)])
  check(100, [2, 1, -1, ...makerEuler(0, 0, 90)])
  check(110, [0, 4, -1])
  expect(pose.slice(0, 60)).toEqual(untouched.slice(0, 60))
  expect(pose.slice(140)).toEqual(untouched.slice(140))
  apply(pose, values)
  check(60, [-6, 3, -1, ...makerEuler(0, 0, 90)])
  expect(pose.slice(60, 70)).toEqual(pose.slice(70, 80))
})

it('writes in the control parent axes and keeps the serialized destination order', () => {
  const group = trs(5, 3, -1)
  group.set([0, 0, 1, 0, 2, 4, 1], 3)
  const body = [
    ...nodes,
    { name: 'Controls', parent: 0, local: group },
    { name: 'Control6', parent: 16, local: trs() },
  ]
  const effectors = [...rig.effectors]
  effectors[5] = 'Controls/Control6'
  const apply = bindMakerIkTargets(body, { ...rig, effectors }, motion)
  const pose = Float64Array.from(body.flatMap((n) => [...n.local]))
  apply(pose, values)
  expect(pose[170]).toBeCloseTo(5.5, 6)
  expect(pose[171]).toBeCloseTo(0, 6)
  expect(pose[172]).toBeCloseTo(0, 6)
  expect(pose[175]).toBeCloseTo(-Math.SQRT1_2, 6)
  expect(pose[176]).toBeCloseTo(Math.SQRT1_2, 6)
  expect(pose[70]).toBeCloseTo(-6, 6)
  expect(pose.slice(60, 70)).toEqual(local().slice(60, 70))
})

it('rejects broken target paths, duplicate slots, self references and invalid parent scales', () => {
  expect(() => bindMakerIkTargets(nodes, { ...rig, poles: rig.poles.slice(1) }, motion)).toThrow(
    'layout',
  )
  expect(() =>
    bindMakerIkTargets(nodes, { ...rig, poles: rig.poles.map(() => 'Control5') }, motion),
  ).toThrow('target')
  expect(() =>
    bindMakerIkTargets(nodes, { ...rig, poles: rig.poles.map(() => 'Missing') }, motion),
  ).toThrow('target')
  expect(() => bindMakerIkTargets(nodes.slice(0, -1), rig, motion)).toThrow('Socket')
  expect(() =>
    bindMakerIkTargets(nodes, rig, {
      ...motion,
      parts: motion.parts.map((p) => ({ ...p, target: 'Control5' })),
    }),
  ).toThrow('source')
  const pose = local()
  pose[7] = 0
  expect(() => bindMakerIkTargets(nodes, rig, motion)(pose, values)).toThrow('scale')
})
