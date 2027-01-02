import type { MakerIkRig } from '../assets/makerIkRig'
import type { Quaternion, Vector } from '../assets/transforms'
import { ikFromTo, ikLookRotation, ikProduct, ikTangent, ikUnit } from './ikRotation'
import { ikSpace, type IkSpace } from './ikSpace'
import { add, inverse, magnitude, rotate, subtract } from './lookMath'
import { makerBodyPaths } from './makerIdle'
import { projectIkJoint, type MakerIkPositions } from './makerIkPositions'
import type { MakerNode } from './makerPose'

const f = Math.fround
type Chains = MakerIkRig['chains']

function plane(a: Vector, b: Vector, c: Vector): Quaternion {
  if (magnitude(subtract(c, a)) < 1e-5) return [0, 0, 0, 1]
  return ikLookRotation(subtract(b, a), subtract(c, a))
}

export function bindMakerIkJoints(
  nodes: readonly MakerNode[],
  rig: Pick<MakerIkRig, 'chains' | 'effectors' | 'poles'>,
) {
  const paths = makerBodyPaths(nodes)
  function resolve(path: string) {
    const i = paths.get(path)
    if (i === undefined || i < 0) throw new Error('Unbound Maker IK joint: ' + path)
    return i
  }
  const rest = ikSpace(nodes, Float64Array.from(nodes.flatMap((n) => Array.from(n.local))))
  const { root, origin, limbs, torso } = rig.chains
  const body = resolve(root)
  const spine = torso.bones.map(resolve)
  if (
    spine.length !== 4 ||
    spine[1] !== body ||
    limbs.length !== 4 ||
    rig.effectors.length !== 9 ||
    rig.poles.length !== 4
  )
    throw new Error('Invalid Maker IK mapping')
  const bindings = limbs.map(({ upper, middle, end, shoulder }, i) => {
    const start = resolve(upper)
    const parent = shoulder === null ? null : resolve(shoulder)
    const swing =
      parent === null
        ? null
        : rotate(
            inverse(rest.worldRotation(parent)),
            subtract(rest.worldPosition(start), rest.worldPosition(parent)),
          )
    const pivot = resolve(middle)
    const tip = resolve(end)
    const first = subtract(rest.worldPosition(pivot), rest.worldPosition(start))
    const last = subtract(rest.worldPosition(tip), rest.worldPosition(pivot))
    const line = subtract(rest.worldPosition(tip), rest.worldPosition(start))
    const direction = rotate(
      inverse(rest.worldRotation(start)),
      ikTangent(first, ikTangent(line, first)),
    )
    return {
      upper: start,
      middle: pivot,
      end: tip,
      direction,
      reach: f(magnitude(first) + magnitude(last)),
      shoulder: parent,
      swing,
      target: resolve(rig.effectors[5 + i]!),
      pole: resolve(rig.poles[i]!),
    }
  })
  return { root: body, origin: resolve(origin), limbs: bindings, spine, head: resolve(torso.head) }
}

export type MakerIkJointsBinding = ReturnType<typeof bindMakerIkJoints>

function align(space: IkSpace, i: number, axis: Vector, direction: Vector, weight = 1) {
  const q = space.worldRotation(i)
  const turn = ikFromTo(rotate(q, axis), direction)
  const to = ikProduct(turn, q)
  if (weight === 1) space.setRotation(i, to)
  else {
    const sign = q.reduce((d, x, j) => d + x * to[j]!, 0) < 0 ? -1 : 1
    const part = (j: number) => f(q[j]! * (1 - weight) + to[j]! * sign * weight)
    space.setRotation(i, ikUnit([part(0), part(1), part(2), part(3)]))
  }
}

/** Solve the spine in world space, preserving the animated offsets from
 * the planes through the thighs and upper arms. The two inner joints
 * swing along the fitted curve and share the twist of the shoulders. */
export function mapMakerIkPose(
  space: IkSpace,
  joints: MakerIkJointsBinding,
  torso: Chains['torso'],
  solution: MakerIkPositions,
) {
  const { worldRotation: q, worldPosition: p, setRotation, setPosition } = space
  const { spine, root, limbs, head } = joints
  if (solution.limbs.length !== 4) throw new Error('Invalid Maker IK solution')
  const solved = new Map<number, Vector>([[root, solution.root]])
  for (const [i, l] of limbs.entries()) {
    const points = solution.limbs[i]!
    solved.set(l.upper, points.upper)
    solved.set(l.middle, points.middle)
    solved.set(l.end, points.end)
  }
  // Snapshot all planes and axes before any ancestor can move.
  function frame(t: number, a: number, b: number, c: number) {
    const raw = plane(p(a), p(b), p(c))
    const result = plane(solved.get(a)!, solved.get(b)!, solved.get(c)!)
    return {
      position: add(solved.get(a)!, rotate(result, rotate(inverse(raw), subtract(p(t), p(a))))),
      rotation: ikProduct(result, inverse(ikProduct(inverse(q(t)), raw))),
    }
  }
  const lArm = limbs[0]!.upper,
    rArm = limbs[1]!.upper
  const hips = spine[0]!,
    neck = spine[3]!
  const base = frame(hips, root, limbs[2]!.upper, limbs[3]!.upper)
  const top = frame(neck, root, lArm, rArm)
  const look = q(head)
  const rotations = limbs.map(({ upper, middle, end, target }) => ({
    upper: frame(upper, upper, middle, end).rotation,
    middle: frame(middle, middle, end, upper).rotation,
    end: q(target),
  }))
  const across = subtract(p(lArm), p(rArm))
  const axes = spine.slice(0, -1).map((bone, i) => {
    const delta = subtract(p(spine[i + 1]!), p(bone))
    const inv = inverse(q(bone))
    return {
      length: magnitude(delta),
      swing: rotate(inv, delta),
      twist: rotate(inv, ikTangent(delta, across)),
    }
  })
  const delta = subtract(solution.root, p(root))
  const curve = spine.map((i) => add(p(i), delta))
  for (let pass = 0; pass < torso.passes; pass++) {
    curve[3] = top.position
    for (let i = 2; i >= 0; i--)
      curve[i] = projectIkJoint(curve[i]!, curve[i + 1]!, axes[i]!.length)
    curve[0] = base.position
    for (let i = 1; i < 4; i++)
      curve[i] = projectIkJoint(curve[i]!, curve[i - 1]!, axes[i - 1]!.length)
    curve[1] = solution.root
  }
  // The neck is pinned to the arm plane again after the last backward pass.
  curve[3] = top.position
  setPosition(hips, curve[0]!)
  setRotation(hips, base.rotation)
  const width = subtract(solved.get(lArm)!, solved.get(rArm)!)
  for (let i = 1; i < 3; i++) {
    const bone = spine[i]!
    const aim = subtract(curve[i + 1]!, p(bone))
    align(space, bone, axes[i]!.swing, aim)
    if (torso.twist > 0)
      align(space, bone, axes[i]!.twist, ikTangent(aim, width), f(i * 0.5 * torso.twist))
  }
  setPosition(neck, curve[3]!)
  setRotation(neck, top.rotation)
  setRotation(head, look)
  for (const [i, { shoulder, swing, upper, middle, end }] of limbs.entries()) {
    if (shoulder !== null && swing)
      align(space, shoulder, swing, subtract(solved.get(upper)!, p(shoulder)))
    const target = rotations[i]!
    setRotation(upper, target.upper)
    setRotation(middle, target.middle)
    setRotation(end, target.end)
  }
}
