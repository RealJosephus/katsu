import { createMotion, type MotionTrack } from './motion'
import type { Mix } from './playback'
import type { Property } from './property'
import type { StudioSceneStep } from './studioScenePlayback'
import { compareTime, type Rational } from './time'

const f = Math.fround

export interface StudioAnimator {
  readonly normalizedTime: number
  readonly speed: number
  readonly stateSpeed: number
  readonly duration: number
}

export interface StudioAnimatorBinding {
  readonly animator: StudioAnimator
  /** A null phase reads the prefab before the first Animator update. */
  readonly sample: (phase: number | null) => Property
}

/** Preserve the order of the native state and instance speed multiplications.
 * Keep whole loops in the accumulator, including when a small step rounds away. */
export function advanceStudioAnimator(
  animator: Pick<StudioAnimator, 'duration' | 'stateSpeed'>,
  phase: number,
  speed: number,
  seconds: number,
) {
  const duration = f(animator.duration)
  if (!(duration > 0 && Number.isFinite(duration)) || seconds < 0)
    throw new RangeError('Invalid Studio Animator interval')
  const rate = f(f(animator.stateSpeed) * f(speed))
  const next = f(f(phase) + f(f(f(seconds) * rate) / duration))
  if (!Number.isFinite(next)) throw new RangeError('Invalid Studio Animator phase')
  return next
}

// All item channels and phases in a frame share the same project cursor.
function stepLookup(steps: readonly StudioSceneStep[]) {
  let previous: Rational | undefined
  let index = -1
  return (time: Rational) => {
    if (time === previous) return index
    let lo = 0,
      hi = steps.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (compareTime(steps[mid]!.time, time) <= 0) lo = mid + 1
      else hi = mid
    }
    previous = time
    index = lo - 1
    return index
  }
}

function phases(
  animator: StudioAnimator,
  steps: readonly StudioSceneStep[],
  target: string | null,
) {
  const start = animator.normalizedTime
  // Load performs a one-second update before Play only for a saved nonzero phase.
  const before = start === 0 ? null : advanceStudioAnimator(animator, 0, animator.speed, 1)
  const values = new Float32Array(steps.length)
  let current = 0
  return {
    advance(index: number, speed: Property | undefined) {
      if (speed !== undefined && typeof speed !== 'number')
        throw new Error('Invalid Studio Animator speed ' + target)
      current =
        index === 0 && start !== 0
          ? start
          : advanceStudioAnimator(animator, current, speed ?? animator.speed, steps[index]!.seconds)
      values[index] = current
    },
    read(index: number) {
      return index < 0 ? before : values[index]!
    },
    target,
  }
}

/** Replace the absolute speed integral only for native replay. One phase
 * history feeds every active channel of an item and every camera. */
export function studioAnimatorTracks(
  tracks: readonly MotionTrack[],
  bindings: ReadonlyMap<string, StudioAnimatorBinding>,
  steps: readonly StudioSceneStep[],
  mix: Mix,
) {
  const rates = createMotion({ tracks: tracks.filter((t) => t.integral) }, mix)
  const histories = new Map<StudioAnimator, ReturnType<typeof phases>>()
  const indexAt = stepLookup(steps)
  const result = tracks.map((track): MotionTrack => {
    const binding = bindings.get(track.id)
    if (!binding) return track
    const { clock, ...rest } = track
    if (!clock) throw new Error('Missing Studio Animator clock')
    const { animator, sample } = binding
    const history = histories.get(animator) ?? phases(animator, steps, clock.target)
    histories.set(animator, history)
    return {
      ...rest,
      sample(time, phase = 'late') {
        const index = indexAt(time)
        return sample(history.read(phase === 'late' ? index : index - 1))
      },
    }
  })
  for (const [index, step] of steps.entries()) {
    const speeds = rates.sample(step.seek ?? step.at)
    for (const history of histories.values())
      history.advance(index, history.target === null ? undefined : speeds.value(history.target))
  }
  return result
}
