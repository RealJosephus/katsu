import type { MakerIkRig } from '../assets/makerIkRig'
import type { MakerIkCorrection, MakerMotionIk } from '../assets/makerMotionIk'
import { ikProduct } from './ikRotation'
import { ikSpace } from './ikSpace'
import { add, clamp, rotate } from './lookMath'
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
    for (let i = index; ;) {
      if (targets.has(i)) throw new Error('Cyclic Maker IK source')
      if (i === root) return
      const parent = nodes[i]?.parent
      if (parent === undefined || parent < 0 || parent >= i)
        throw new Error('Invalid Maker IK path')
      i = parent
    }
  }
  function bind(name: string, index: number, slot: number) {
    const source = names.get(name)
    if (source === undefined) throw new Error('Missing Maker IK source: ' + name)
    ancestry(source)
    ancestry(nodes[index]!.parent)
    const drivers = motion.corrections.get(slot) ?? []
    return { source, index, drivers }
  }
  const links = motion.parts.flatMap(({ target, pole }, i) => [
    bind(target, ends[i + 5]!, 2 * i),
    bind(pole, poles[i]!, 2 * i + 1),
  ])

  return (local: Float64Array, values: ShapeValues) => {
    const space = ikSpace(nodes, local)
    const body = space.worldRotation(root)
    for (const { source, index, drivers } of links) {
      const delta = makerIkOffset(drivers, values)
      // Translation uses the body axes without its scale. Rotation is
      // post-multiplied in the tracked joint's own basis.
      space.setPosition(
        index,
        add(space.worldPosition(source), rotate(body, [delta[0]!, delta[1]!, delta[2]!])),
      )
      space.setRotation(
        index,
        ikProduct(space.worldRotation(source), makerEuler(delta[3]!, delta[4]!, delta[5]!)),
      )
    }
  }
}
