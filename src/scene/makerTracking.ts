import { lookSetting, type LookPart } from '../formats/kk/tracking'
import type { Point } from './camera'
import type { MakerNode } from './makerPose'

const targets = {
  eyes: {
    anchor: 'cf_s_head',
    pivot: 'N_EyesLookTargetP',
    child: 'N_EyesLookTarget',
    height: 0.07,
    distance: 2,
  },
  neck: {
    anchor: 'cf_s_spine03',
    pivot: 'N_NeckLookTargetP',
    child: 'N_NeckLookTarget',
    height: 0.27,
    distance: 0.8,
  },
} as const

/** Resolve the target, not the look controller's rotation. Camera, animation
 * and look-away modes all receive the camera position with different patterns.
 * A directional target moves with the current head or spine transform. */
export function bindMakerTarget(nodes: readonly MakerNode[], part: LookPart) {
  const spec = targets[part]
  function find(name: string, parent?: number) {
    const matches = nodes.flatMap((node, i) =>
      node.name === name && (parent === undefined || node.parent === parent) ? [i] : [],
    )
    if (matches.length !== 1) throw new Error('Unmatched Maker tracking node: ' + name)
    return matches[0]!
  }
  const anchor = find(spec.anchor)
  const pivot = find(spec.pivot, anchor)
  find(spec.child, pivot)
  const scale = nodes[pivot]!.local
  if (scale.length !== 10 || !Number.isFinite(scale[8]) || !Number.isFinite(scale[9]))
    throw new Error('Invalid Maker target scale')
  const vertical = scale[8]!,
    forward = scale[9]! * Math.fround(spec.distance)
  return (id: number, rate: number, camera: Point, world: readonly Float64Array[]) => {
    if (!Number.isFinite(rate) || rate < 0 || rate > 1)
      throw new RangeError('Invalid Maker tracking amount')
    const { pattern, target, angle } = lookSetting(part, id)
    if (!target) {
      if (!camera.every(Number.isFinite)) throw new Error('Invalid Maker tracking camera')
      return { pattern, position: camera }
    }
    const m = world[anchor]
    if (!m || m.length !== 16) throw new Error('Missing Maker target transform')
    // The local pivot turns clockwise from up. Preserve the full parent
    // transform, including signed scale and shear, for both target offsets.
    const z = Math.fround((360 - angle) * Math.fround(Math.PI / 180))
    const y = vertical * Math.fround(rate)
    const dx = -Math.sin(z) * y
    const dy = Math.fround(spec.height) + Math.cos(z) * y
    const component = (i: number) =>
      Math.fround(m[i]! * dx + m[i + 4]! * dy + m[i + 8]! * forward + m[i + 12]!)
    const position: Point = [component(0), component(1), component(2)]
    if (!position.every(Number.isFinite)) throw new Error('Invalid Maker tracking position')
    return { pattern, position }
  }
}
