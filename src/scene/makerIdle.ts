import type { MakerIdle } from '../assets/makerIdle'
import { advanceAnimator, animatorSampler } from '../timeline/animator'
import type { Rational } from '../timeline/time'
import type { MakerNode } from './makerPose'

/** Supply the previous frame only when continuing the same bound character.
 * Bind, seek and replay start from all of the clip's channels. */
export type MakerIdleTime = ({ readonly elapsed: Rational } | { readonly normalized: number }) & {
  readonly previousLocal?: Float64Array
}

export interface MakerIdleStep {
  /** Scaled frame delta shared with the late controllers. */
  readonly seconds: number
  /** Animator speed applies only to the clip. */
  readonly speed?: number
  readonly action?: 'rebind' | { readonly play: number }
}

/** Play selects an exact phase for this update. Binding the controller
 * instead starts at zero and consumes the first interval immediately. */
export function advanceMakerIdle(
  { state, clip }: Pick<MakerIdle, 'state' | 'clip'>,
  { seconds, speed = 1, action }: MakerIdleStep,
  previous = 0,
) {
  const clock = { duration: clip.end - clip.start, stateSpeed: state.speed }
  if (
    speed < 0 ||
    !Number.isFinite(Math.fround(speed)) ||
    seconds < 0 ||
    !Number.isFinite(Math.fround(seconds))
  )
    throw new RangeError('Invalid Maker Animator step')
  const play = action !== undefined && action !== 'rebind'
  const start = play ? action.play : action === 'rebind' ? 0 : previous
  if (start < 0) throw new RangeError('Invalid Maker Animator phase')
  const normalized = advanceAnimator(clock, start, speed, play ? 0 : seconds)
  return { normalized, seconds: Math.fround(seconds) }
}

/** Both the Animator and IK controls are rooted at the original body prefab. */
export function makerBodyPaths(nodes: readonly MakerNode[]) {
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
  return slots
}

/** Sample the body Animator before shape corrections, look tracking and IK. */
export function bindMakerIdle(
  nodes: readonly MakerNode[],
  { state, clip, writes }: Pick<MakerIdle, 'state' | 'clip' | 'writes'>,
) {
  if (
    writes.length !== clip.bindings.length ||
    clip.bindings.some((_, i) => typeof writes[i] !== 'boolean')
  )
    throw new Error('Invalid Maker animation write mask')
  const slots = makerBodyPaths(nodes)
  const offsets = clip.bindings.map(({ path, channel }) => {
    const index = slots.get(path)
    if (!path || index === undefined || index < 0)
      throw new Error('Unmatched Maker animation target: ' + path)
    return index * 10 + (channel === 'rotation' ? 3 : channel === 'scale' ? 7 : 0)
  })
  const sample = animatorSampler(state, clip, 0, 'single')
  return (local: Float64Array, time: MakerIdleTime) => {
    const previous = time.previousLocal
    if (
      local.length !== nodes.length * 10 ||
      (previous && (previous.length !== local.length || !previous.every(Number.isFinite)))
    )
      throw new Error('Invalid Maker animation buffer')
    const values = 'normalized' in time ? sample.normalized(time.normalized) : sample(time.elapsed)
    for (const [i, offset] of offsets.entries()) {
      const value = values[i]!
      if (!previous || writes[i]) local.set(value, offset)
      else for (let j = 0; j < value.length; j++) local[offset + j] = previous[offset + j]!
    }
  }
}
