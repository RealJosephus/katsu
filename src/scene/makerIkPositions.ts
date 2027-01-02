import type { MakerIkRig } from '../assets/makerIkRig'
import type { Vector } from '../assets/transforms'
import { ikLookRotation } from './ikRotation'
import { add, magnitude, normalized, rotate, scale, subtract } from './lookMath'

const f = Math.fround

export interface MakerIkJoints {
  readonly upper: Vector
  readonly middle: Vector
  readonly end: Vector
}

export interface MakerIkPositions {
  readonly root: Vector
  readonly limbs: readonly MakerIkJoints[]
}

export interface MakerIkGoal extends MakerIkJoints {
  readonly target: Vector
  readonly pole: Vector
}

function distance(a: Vector, b: Vector) {
  return magnitude(subtract(a, b))
}

export function projectIkJoint(point: Vector, anchor: Vector, length: number) {
  return add(anchor, scale(normalized(subtract(point, anchor)), length))
}

function measure(root: Vector, limb: MakerIkGoal) {
  const { upper, middle, end, target, pole } = limb
  const base = distance(upper, root)
  const first = distance(upper, middle)
  const second = distance(middle, end)
  const squared = f(first * first)
  const difference = f(squared - f(second * second))
  if (
    !(base > 0 && first > 0 && second > 0) ||
    !Number.isFinite(difference) ||
    !Number.isFinite(base) ||
    !target.every(Number.isFinite) ||
    !pole.every(Number.isFinite)
  )
    throw new Error('Invalid Maker IK segment')
  return {
    ...limb,
    base,
    first,
    second,
    squared,
    difference,
    limit: f(f(first + second) * f(0.99999)),
  }
}

function bend(limb: ReturnType<typeof measure>, usePole: boolean) {
  const { upper, middle, target, pole, limit, difference, squared } = limb
  const axis = subtract(target, upper)
  const size = magnitude(axis)
  if (!size) return middle
  // Clamp the triangle, not the effector. Nearly straight legs still need
  // a defined plane when mapping the solution back to rotations.
  const extent = Math.min(size, limit)
  const forward = scale(scale(axis, 1 / size), extent)
  const along = f((extent * extent + difference) / (2 * extent))
  const height = f(Math.sqrt(Math.max(0, f(squared - along * along))))
  const hint = usePole ? normalized(subtract(pole, upper)) : subtract(middle, upper)
  return add(upper, rotate(ikLookRotation(forward, hint), [0, height, along]))
}

/** Four fully weighted Maker limbs sharing a movable root. Inputs are
 * world positions after bend limiting. Recompute lengths
 * for each pose because shape changes alter the reach of every chain. */
export function solveMakerIkPositions(
  settings: Pick<MakerIkRig['chains'], 'iterations' | 'links'>,
  input: {
    readonly root: Vector
    readonly limbs: readonly MakerIkGoal[]
    readonly bodyOffset?: Vector
  },
  onIteration?: (positions: MakerIkPositions) => void,
): MakerIkPositions {
  const { iterations, links } = settings
  if (
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 32 ||
    input.limbs.length !== 4 ||
    links.length !== 4
  )
    throw new Error('Invalid Maker IK system')
  let root = input.root
  const limbs = input.limbs.map((l) => measure(root, l))
  const constraints = links.map(({ a, b, push, pull }) => {
    const left = limbs[a],
      right = limbs[b]
    if (!left || !right || left === right || !(push >= 0 && push <= 1 && pull >= 0 && pull <= 1))
      throw new Error('Invalid Maker IK link')
    return { left, right, push, pull, rest: distance(left.upper, right.upper) }
  })
  // Body pull offsets the root and the two child effectors. Segment
  // lengths and coupling distances still refer to the unshifted pose.
  if (input.bodyOffset) {
    if (!input.bodyOffset.every(Number.isFinite)) throw new Error('Invalid Maker IK body offset')
    root = add(root, input.bodyOffset)
    for (const thigh of limbs.slice(2)) thigh.upper = add(thigh.upper, input.bodyOffset)
  }
  function constrain() {
    for (const { left, right, push, pull, rest } of constraints) {
      const delta = subtract(right.upper, left.upper)
      const length = magnitude(delta)
      if (!length || length === rest) continue
      const elasticity = length > rest ? pull : push
      const shift = scale(scale(delta, f((1 - elasticity) * (1 - rest / length))), 0.5)
      left.upper = add(left.upper, shift)
      right.upper = subtract(right.upper, shift)
    }
  }
  function positions() {
    return { root, limbs: limbs.map(({ upper, middle, end }) => ({ upper, middle, end })) }
  }
  const passes = Math.max(2, Math.min(4, iterations))
  for (let i = 0; i < iterations; i++) {
    // Solve back from each pinned end using the current bend plane.
    for (const limb of limbs) {
      limb.end = limb.target
      limb.middle = projectIkJoint(bend(limb, false), limb.end, limb.second)
      limb.upper = projectIkJoint(limb.upper, limb.middle, limb.first)
    }
    constrain()
    // All four chains have unit pull. Accumulate their displacements
    // about the same root before enforcing the links in serialized order.
    let center = root
    for (const { upper, base } of limbs) {
      const projection = projectIkJoint(root, upper, base)
      center = add(center, scale(subtract(projection, root), 0.25))
    }
    root = center
    for (let j = 0; j < passes; j++) {
      constrain()
      for (const limb of limbs) {
        const delta = subtract(limb.upper, root)
        const length = magnitude(delta)
        if (length && length !== limb.base)
          limb.upper = subtract(limb.upper, scale(delta, f(1 - limb.base / length)))
      }
    }
    for (const limb of limbs) {
      limb.upper = projectIkJoint(limb.upper, root, limb.base)
      limb.middle = projectIkJoint(limb.middle, limb.upper, limb.first)
      limb.end = projectIkJoint(limb.end, limb.middle, limb.second)
    }
    onIteration?.(positions())
  }
  // Pole targets take over only after the last forward pass.
  for (const limb of limbs) {
    limb.end = limb.target
    limb.middle = bend(limb, true)
  }
  return positions()
}
