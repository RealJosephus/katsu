import type { MakerIdle } from '../assets/makerIdle'
import { animatorSampler } from '../timeline/animator'
import type { Rational } from '../timeline/time'
import type { MakerNode } from './makerPose'

export type MakerIdleTime = { readonly elapsed: Rational } | { readonly normalized: number }

/** Sample the body Animator before shape corrections, look tracking and IK.
 * Paths are relative to its prefab root, never to the mounted head. */
export function bindMakerIdle(nodes: readonly MakerNode[], { state, clip }: MakerIdle) {
  const paths = new Map<number, string>()
  const slots = new Map<string, number>()
  for (const [index, node] of nodes.entries()) {
    const root = node.name === 'p_cf_body_bone'
    const prefix = paths.get(node.parent)
    if (!root && prefix === undefined) continue
    if (!node.name || node.name.includes('/')) throw new Error('Invalid Maker animation path')
    const path = root ? '' : prefix ? prefix + '/' + node.name : node.name
    paths.set(index, path)
    slots.set(path, slots.has(path) ? -1 : index)
  }
  if (!slots.has('') || slots.get('') === -1)
    throw new Error('Missing or ambiguous Maker animation root')
  const offsets = clip.bindings.map(({ path, channel }) => {
    const index = slots.get(path)
    if (!path || index === undefined || index < 0)
      throw new Error('Unmatched Maker animation target: ' + path)
    return index * 10 + (channel === 'rotation' ? 3 : channel === 'scale' ? 7 : 0)
  })
  const sample = animatorSampler(state, clip, 0)
  return (local: Float64Array, time: MakerIdleTime) => {
    if (local.length !== nodes.length * 10) throw new Error('Invalid Maker animation buffer')
    const values = 'normalized' in time ? sample.normalized(time.normalized) : sample(time.elapsed)
    for (const [i, offset] of offsets.entries()) local.set(values[i]!, offset)
  }
}
