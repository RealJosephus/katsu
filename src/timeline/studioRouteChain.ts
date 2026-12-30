import type { Vector } from '../assets/transforms'
import type { StudioMount } from './studioRig'
import type { StudioRouteGuide } from './studioRoute'
import { studioRouteStart, type StudioRouteGuides } from './studioRoutePlayback'
import { studioRouteAxes, studioRouteQuaternion } from './studioRouteScale'
import { studioRouteChain, type StudioRouteBasis } from './studioRouteSpace'
import type { Rational } from './time'

const one: Vector = [1, 1, 1]

/** Ancestor movement is complete before a nested tween reads its knots. The
 * parent's pending look and scale correction still belong to LateUpdate. */
export function studioRouteParents(chain: readonly StudioMount[], start: StudioRouteGuide) {
  const scale = chain.map((m) => m.scale)
  const initial = studioRouteStart(start)
  let first = one,
    other = one
  return (time: Rational, guides?: StudioRouteGuides, late = guides) => {
    const before: StudioRouteBasis[] = []
    const after: StudioRouteBasis[] = []
    let parentAxes: ReturnType<typeof studioRouteAxes> | undefined
    for (const [index, mount] of chain.entries()) {
      const current = scale[index]!
      function pose(phase: 'update' | 'late', values?: StudioRouteGuides) {
        const sample = mount.route?.(time, phase) ?? values?.get(mount.id) ?? mount
        return {
          position: sample.position,
          rotation: studioRouteQuaternion(sample.rotation),
          scale: current,
        }
      }
      before.push(pose('update', guides))
      const final = pose('late', late)
      // Only the route and folder roots have a scale guide. The moving
      // transform between two roots inherits its parent's correction.
      parentAxes = studioRouteAxes(final, parentAxes, !mount.route)
      scale[index] = parentAxes.scale
      after.push({ ...final, scale: parentAxes.scale })
    }
    const parent = studioRouteChain(before)
    const scales = { root: parent.scale, first, other }
    const rotation = late?.get(start.point.id)?.rotation ?? initial
    first = studioRouteAxes({ rotation, scale: first }, parentAxes, true).scale
    other = studioRouteAxes({ rotation: [0, 0, 0, 1], scale: other }, parentAxes, true).scale
    return { parent, scales, lateParent: studioRouteChain(after) }
  }
}
