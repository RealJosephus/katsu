import type { MakerIkRig } from '../assets/makerIkRig'
import type { MakerIkCorrection, MakerMotionIk } from '../assets/makerMotionIk'
import { multiplyRotation, type Quaternion, type Vector } from '../assets/transforms'
import { add, clamp, inverse, rotate, subtract, unitRotation, vector } from './lookMath'
import { makerBodyPaths } from './makerIdle'
import { makerLerp, makerLerpAngle } from './makerMath'
import type { MakerNode } from './makerPose'
import { makerEuler } from './makerRotation'
import type { ShapeValues } from './shapeCurves'

export function makerIkOffset(drivers: readonly MakerIkCorrection[], values: ShapeValues) {
  const result = new Float32Array(6)
  for (const { control, small, large } of drivers) {
    const value = Math.fround(values[control]!)
    if (!Number.isFinite(value)) throw new Error('Invalid Maker IK control: ' + control)
    const high = value >= 0.5
    const t = clamp(high ? 2 * value - 1 : 2 * value)
    for (let i = 0; i < 6; i++) {
      const from = high ? 0 : small[i]!
      const to = high ? large[i]! : 0
      const delta = i < 3 ? makerLerp(from, to, t) : makerLerpAngle(from, to, t)
      result[i] = result[i]! + delta
      if (!Number.isFinite(result[i])) throw new Error('Invalid Maker IK offset')
    }
  }
  return result
}

function rotation(local: Float64Array, k: number): Quaternion {
  return [local[k + 3]!, local[k + 4]!, local[k + 5]!, local[k + 6]!]
}

function position(local: Float64Array, k: number) {
  return vector(local[k]!, local[k + 1]!, local[k + 2]!)
}

/** Motion names select sources. Only the solver's original Transform links
 * select destinations. Both bindings precede any per-frame writes. */
export function bindMakerIkTargets(
  nodes: readonly MakerNode[],
  rig: Pick<MakerIkRig, 'effectors' | 'poles'>,
  motion: MakerMotionIk,
) {
  if (rig.effectors.length !== 9 || rig.poles.length !== 4 || motion.parts.length !== 4)
    throw new Error('Invalid Maker IK target layout')
  const paths = makerBodyPaths(nodes)
  const root = paths.get('')!
  const targets = new Set<number>()
  function target(path: string) {
    const index = paths.get(path)
    if (!path || index === undefined || index < 0 || targets.has(index))
      throw new Error('Invalid Maker IK target: ' + path)
    targets.add(index)
    return index
  }
  const ends = rig.effectors.map(target)
  const poles = rig.poles.map(target)
  const names = new Map<string, number>()
  for (const index of paths.values()) {
    const node = nodes[index]
    if (node && !names.has(node.name)) names.set(node.name, index)
  }
  function ancestry(index: number) {
    const offsets: number[] = []
    for (let i = index; ;) {
      if (targets.has(i)) throw new Error('Cyclic Maker IK source')
      offsets.push(i * 10)
      if (i === root) return offsets
      const parent = nodes[i]?.parent
      if (parent === undefined || parent < 0 || parent >= i)
        throw new Error('Invalid Maker IK path')
      i = parent
    }
  }
  function bind(name: string, index: number, slot: number) {
    const source = names.get(name)
    if (source === undefined) throw new Error('Missing Maker IK source: ' + name)
    const chain = ancestry(source)
    const parents = ancestry(nodes[index]!.parent).reverse()
    const drivers = motion.corrections.get(slot) ?? []
    return { chain, parents, drivers, offset: 10 * index }
  }
  const links = motion.parts.flatMap(({ target, pole }, i) => [
    bind(target, ends[i + 5]!, 2 * i),
    bind(pole, poles[i]!, 2 * i + 1),
  ])

  return (local: Float64Array, values: ShapeValues) => {
    if (local.length !== 10 * nodes.length) throw new Error('Invalid Maker IK pose buffer')
    const body = rotation(local, root * 10)
    for (const { chain, parents, drivers, offset } of links) {
      const delta = makerIkOffset(drivers, values)
      let p: Vector = [0, 0, 0]
      let q = makerEuler(delta[3]!, delta[4]!, delta[5]!)
      for (const k of chain) {
        const r = rotation(local, k)
        const scaled = vector(p[0] * local[k + 7]!, p[1] * local[k + 8]!, p[2] * local[k + 9]!)
        p = add(position(local, k), rotate(r, scaled))
        q = multiplyRotation(r, q)
      }
      // Translation uses the body axes without its scale. Rotation is
      // post-multiplied in the tracked joint's own basis.
      p = add(p, rotate(body, [delta[0]!, delta[1]!, delta[2]!]))
      for (const k of parents) {
        const r = inverse(rotation(local, k))
        const v = rotate(r, subtract(p, position(local, k)))
        p = vector(v[0] / local[k + 7]!, v[1] / local[k + 8]!, v[2] / local[k + 9]!)
        if (!p.every(Number.isFinite)) throw new Error('Invalid Maker IK target scale')
        q = multiplyRotation(r, q)
      }
      local.set(p, offset)
      local.set(unitRotation(q), offset + 3)
    }
  }
}
