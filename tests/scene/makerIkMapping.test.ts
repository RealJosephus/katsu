import { expect, it } from 'vitest'
import type { Vector } from '../../src/assets/transforms'
import { bindMakerBodyIk, makerBodyPull } from '../../src/scene/makerBodyIk'
import { ikFromTo, ikTangent, limitIkDirection } from '../../src/scene/ikRotation'
import { ikSpace } from '../../src/scene/ikSpace'
import { add, forward, right, rotate, up } from '../../src/scene/lookMath'
import { bindMakerIkJoints, mapMakerIkPose } from '../../src/scene/makerIkMapping'
import { makerEuler, type MakerNode } from '../../src/scene/makerPose'

function near(v: Vector, expected: Vector) {
  v.forEach((value, i) => expect(Math.abs(value - expected[i]!)).toBeLessThan(1e-6))
}

function setup() {
  const nodes: MakerNode[] = []
  const paths: string[] = []
  function addNode(name: string, parent: number, p: Vector = [0, 0, 0]) {
    const id = nodes.length
    nodes.push({ name, parent, local: Float32Array.of(...p, 0, 0, 0, 1, 1, 1, 1) })
    paths.push(parent < 0 ? '' : paths[parent] ? paths[parent] + '/' + name : name)
    return id
  }
  const addControl = (name: string) => paths[addNode(name, 0)]!
  const origin = addNode('p_cf_body_bone', -1)
  const hips = addNode('Hips', origin, [0, -1, 0])
  const root = addNode('Root', hips, up)
  const middle = addNode('Middle', root, up)
  const neck = addNode('Neck', middle, up)
  const head = addNode('Head', neck, up)
  const limbs = Array.from({ length: 4 }, (_, i) => {
    const x = i % 2 ? 1 : -1
    const parent = i < 2 ? addNode('Shoulder' + i, middle, [x, 1, 0]) : hips
    const start = addNode('Upper' + i, parent, [x, 0, 0])
    const pivot = addNode('Pivot' + i, start, [0, -1, 1])
    const tip = addNode('Tip' + i, pivot, [0, -1, 0])
    return {
      upper: paths[start]!,
      middle: paths[pivot]!,
      end: paths[tip]!,
      shoulder: i < 2 ? paths[parent]! : null,
    }
  })
  const torso = {
    bones: [hips, root, middle, neck].map((i) => paths[i]!),
    head: paths[head]!,
    passes: 3,
    twist: 1,
  }
  const rig = {
    chains: {
      limbs,
      root: paths[root]!,
      origin: '',
      iterations: 4,
      links: [
        { a: 0, b: 3, push: 0.5, pull: 1 },
        { a: 1, b: 2, push: 0.5, pull: 1 },
        { a: 0, b: 1, push: 0, pull: 0 },
        { a: 2, b: 3, push: 0, pull: 0 },
      ],
      torso,
      pull: { vertical: 0.5, horizontal: 0 },
    },
    effectors: Array.from({ length: 9 }, (_, i) => addControl('Effector' + i)),
    poles: Array.from({ length: 4 }, (_, i) => addControl('Pole' + i)),
  }
  const joints = bindMakerIkJoints(nodes, rig)
  const local = Float64Array.from(nodes.flatMap((n) => [...n.local]))
  return { nodes, local, rig, joints, space: ikSpace(nodes, local) }
}

it('maps a rigid motion through the hip and shoulder planes while keeping the animated head direction', () => {
  const { rig, joints, space } = setup()
  const turn = makerEuler(0, 90, 0)
  const move = (i: number) => add(rotate(turn, space.worldPosition(i)), [1, 2, -1])
  const curve = joints.spine.map(move)
  const limbs = joints.limbs.map(({ upper, middle, end, target }) => {
    space.setRotation(target, makerEuler(90, 0, 0))
    return { upper: move(upper), middle: move(middle), end: move(end) }
  })
  mapMakerIkPose(space, joints, rig.chains.torso, { root: move(joints.root), limbs })
  for (const [i, bone] of joints.spine.entries()) near(space.worldPosition(bone), curve[i]!)
  for (const [i, limb] of joints.limbs.entries()) {
    for (const key of ['upper', 'middle', 'end'] as const)
      near(space.worldPosition(limb[key]), limbs[i]![key])
    near(rotate(space.worldRotation(limb.end), up), forward)
  }
  near(rotate(space.worldRotation(joints.head), forward), forward)
  near(rotate(space.worldRotation(joints.root), forward), right)
})

it('round trips a child under rotated nonuniform scales and rejects invalid bindings', () => {
  const { nodes, local, space, joints, rig } = setup()
  const joint = joints.limbs[0]!.middle
  local.set([2, 4, 0.5], 7)
  space.setRotation(joints.root, makerEuler(10, 30, 40))
  space.setPosition(joint, [1, 2, -1])
  space.setRotation(joint, makerEuler(0, -90, 0))
  near(space.worldPosition(joint), [1, 2, -1])
  near(rotate(space.worldRotation(joint), right), forward)
  local[7] = 0
  expect(() => space.setPosition(joint, up)).toThrow('scale')
  expect(() => space.setRotation(joint, [0, 0, 0, 0])).toThrow('rotation')
  rig.chains.torso.bones[0] = 'Missing'
  expect(() => bindMakerIkJoints(nodes, rig)).toThrow('joint')
  expect(() => ikSpace(nodes, local.slice(10))).toThrow('buffer')
})

it('limits overextension and composes left then right hand pull using the previous reach', () => {
  const { space, joints, rig } = setup()
  const [a, b] = joints.limbs
  space.setPosition(a!.target, [-2, 6, 0])
  space.setPosition(b!.target, [2, 7, 0])
  near(makerBodyPull(space, joints, rig.chains.pull, [2, 2]), [0, 1.5, 0])
  near(makerBodyPull(space, joints, rig.chains.pull, [4, 4]), [0, 0.5, 0])
  expect(() => makerBodyPull(space, joints, rig.chains.pull, [2, NaN])).toThrow('reach')
  const toward = limitIkDirection(up, right)
  const t = (0.5 / 0.505) * (1 - 0.005 / 0.5)
  near(toward, [Math.sin((t * Math.PI) / 2), Math.cos((t * Math.PI) / 2), 0])
  near(limitIkDirection(up, [0, -1, 0]), up)
  expect(limitIkDirection(up, up)).toBe(up)
  const opposite = limitIkDirection(right, [-1, 0.003, 0])
  expect(opposite[2]).toBeLessThan(-0.002)
  expect(opposite[1]).toBe(0)
  const offset = limitIkDirection(right, [-1, 0.005, 0])
  expect(offset[1]).toBeGreaterThan(0.004)
  expect(offset[2]).toBe(0)
})

it('solves all four effectors with explicit continuation state and repeatable seeks', () => {
  const { nodes, local, space, joints, rig } = setup()
  const parts = joints.limbs.map(({ middle, end, pole, target }) => {
    space.setPosition(target, space.worldPosition(end))
    space.setPosition(pole, space.worldPosition(middle))
    space.setRotation(target, makerEuler(0, 90, 0))
    return { target: 'Target', pole: 'Pole', position: 1, rotation: 1, bend: 1 }
  })
  const solve = bindMakerBodyIk(nodes, rig, { parts })
  const first = local.slice()
  const reach = solve(local)
  for (const n of reach) expect(n).toBeCloseTo(1 + Math.SQRT2, 6)
  for (const { end, target } of joints.limbs) {
    near(space.worldPosition(end), space.worldPosition(target))
    near(rotate(space.worldRotation(end), forward), right)
  }
  const different = first.slice()
  solve(different, [0.5, 0.5])
  expect(different).not.toEqual(local)
  expect(solve(first)).toEqual(reach)
  expect(first).toEqual(local)
  parts[1]!.bend = 0.5
  expect(() => bindMakerBodyIk(nodes, rig, { parts })).toThrow('weights')
})

it('handles coincident, antiparallel and parallel directions without borrowing another frame', () => {
  near(rotate(ikFromTo(right, [-1, 0, 0]), up), up)
  near(rotate(ikFromTo(up, [0, -1, 0]), up), [0, -1, 0])
  near(rotate(ikFromTo([0, 0, 0], up), right), right)
  near(rotate(ikFromTo(right, [1, 0.0001, 0]), right), right)
  near(rotate(ikFromTo(right, up), right), up)
  near(ikTangent(right, right), up)
  near(ikTangent(up, [1, 2, 0]), right)
})
