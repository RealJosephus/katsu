import type { MakerIkRig } from '../assets/makerIkRig'
import type { MakerMotionIk } from '../assets/makerMotionIk'
import type { Vector } from '../assets/transforms'
import { ikFromTo, ikProduct, ikTangent, ikUnit, limitIkDirection } from './ikRotation'
import { ikSpace, type IkSpace } from './ikSpace'
import { add, dot, magnitude, rotate, scale, subtract, up } from './lookMath'
import { bindMakerIkJoints, mapMakerIkPose, type MakerIkJointsBinding } from './makerIkMapping'
import { solveMakerIkPositions } from './makerIkPositions'
import type { MakerNode } from './makerPose'

const f = Math.fround
export type MakerIkReach = readonly [number, number]

function limitBends(space: IkSpace, joints: MakerIkJointsBinding) {
  const { worldRotation: q, worldPosition: p, setRotation } = space
  for (const { upper, middle, end, direction } of joints.limbs) {
    const keep = q(end)
    const normal = rotate(q(upper), scale(direction, -1))
    const segment = subtract(p(end), p(middle))
    const clamped = limitIkDirection(normal, segment)
    if (clamped !== segment) setRotation(middle, ikProduct(ikFromTo(segment, clamped), q(middle)))
    // The projected tangent uses the updated end position. Restore the
    // animated end orientation after both adjustments to its parent.
    const tangent = ikTangent(subtract(p(middle), p(upper)), subtract(p(end), p(middle)))
    const turn = ikFromTo(tangent, normal)
    setRotation(middle, ikUnit(ikProduct(turn, q(middle))))
    setRotation(end, keep)
  }
}

function project(value: Vector, axis: Vector, weight: number): Vector {
  if (!weight) return [0, 0, 0]
  return scale(scale(scale(axis, dot(value, axis)), 1 / dot(axis, axis)), weight)
}

/** The second hand is measured against a shoulder already displaced by
 * the first. The solver reads the previous lengths before refreshing them. */
export function makerBodyPull(
  space: IkSpace,
  joints: MakerIkJointsBinding,
  pull: MakerIkRig['chains']['pull'],
  previous?: MakerIkReach,
) {
  let shift: Vector = [0, 0, 0]
  for (let i = 0; i < 2; i++) {
    const { upper, target, reach } = joints.limbs[i]!
    const limit = previous ? previous[i]! : reach
    if (!Number.isFinite(limit) || limit <= 0) throw new Error('Invalid Maker IK reach')
    const delta = subtract(space.worldPosition(target), add(space.worldPosition(upper), shift))
    const distance = magnitude(delta)
    if (distance >= limit)
      shift = add(shift, scale(scale(delta, 1 / distance), f(distance - limit)))
  }
  const axis = rotate(space.worldRotation(joints.origin), up)
  return add(
    project(shift, axis, pull.vertical),
    project(shift, ikTangent(axis, shift), pull.horizontal),
  )
}

/** One full-body pass for the fully weighted high-poly Maker idle. A seek
 * restores the prefab reach. Continuous playback carries only the two
 * arm lengths in addition to the Animator's previous local channels. */
export function bindMakerBodyIk(
  nodes: readonly MakerNode[],
  rig: Pick<MakerIkRig, 'chains' | 'effectors' | 'poles'>,
  motion: Pick<MakerMotionIk, 'parts'>,
) {
  if (
    motion.parts.length !== 4 ||
    motion.parts.some((part) => part.position !== 1 || part.rotation !== 1 || part.bend !== 1)
  )
    throw new Error('Unsupported Maker body IK weights')
  const joints = bindMakerIkJoints(nodes, rig)
  const { chains } = rig
  return (local: Float64Array, previous?: MakerIkReach): MakerIkReach => {
    const space = ikSpace(nodes, local)
    const bodyOffset = makerBodyPull(space, joints, chains.pull, previous)
    limitBends(space, joints)
    const p = space.worldPosition
    const limbs = joints.limbs.map((l) => ({
      upper: p(l.upper),
      middle: p(l.middle),
      end: p(l.end),
      target: p(l.target),
      pole: p(l.pole),
    }))
    function reach(i: number) {
      const { upper, middle, end } = limbs[i]!
      return f(magnitude(subtract(upper, middle)) + magnitude(subtract(middle, end)))
    }
    const solution = solveMakerIkPositions(chains, { root: p(joints.root), limbs, bodyOffset })
    mapMakerIkPose(space, joints, chains.torso, solution)
    return [reach(0), reach(1)]
  }
}
