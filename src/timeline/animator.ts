import type { AnimatorState } from '../assets/animator'
import type { StreamKey, TransformClip } from '../assets/animationClip'
import { transformRotation, type Quaternion, type Vector } from '../assets/transforms'
import { assertOrigin } from '../io/source'
import { progress } from './curve'
import { unit } from './property'
import {
  addTime,
  compareTime,
  difference,
  loopTime,
  rational,
  scaleTime,
  type Rational,
} from './time'

function checkBinary32(value: number) {
  if (!Number.isFinite(value) || Math.fround(value) !== value)
    throw new Error('Expected a finite binary32 value')
}

/** Preserve the binary fraction stored by the game, including subnormal rates. */
export function binary32(value: number) {
  checkBinary32(value)
  const view = new DataView(new ArrayBuffer(4))
  view.setFloat32(0, value)
  const bits = view.getUint32(0)
  const exponent = (bits >>> 23) & 255
  const significand = BigInt((bits & 0x7fffff) + (exponent ? 0x800000 : 0)) * (value < 0 ? -1n : 1n)
  const shift = Math.max(1, exponent) - 150
  return shift < 0
    ? rational(significand, 1n << BigInt(-shift))
    : rational(significand << BigInt(shift))
}

const f = Math.fround

export interface AnimatorClock {
  readonly duration: number
  readonly stateSpeed: number
}

/** Native playback keeps whole loops in the accumulator. Multiply the
 * two rates before scaling the interval, even when a step rounds away. */
export function advanceAnimator(
  clock: AnimatorClock,
  phase: number,
  speed: number,
  seconds: number,
) {
  const duration = f(clock.duration)
  if (!(duration > 0 && Number.isFinite(duration)) || seconds < 0)
    throw new RangeError('Invalid Animator interval')
  const rate = f(f(clock.stateSpeed) * f(speed))
  const next = f(f(phase) + f(f(f(seconds) * rate) / duration))
  if (!Number.isFinite(next)) throw new RangeError('Invalid Animator phase')
  return next
}

function streamed(keys: readonly StreamKey[], time: number, single: boolean) {
  let lo = 0,
    hi = keys.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1
    if (keys[mid]!.time <= time) lo = mid
    else hi = mid
  }
  const { time: start, a, b, c, d } = keys[lo]!
  const t = time - start
  if (single) {
    const u = f(t)
    return f(f(f(f(f(f(a * u) + b) * u) + c) * u) + d)
  }
  return ((a * t + b) * t + c) * t + d
}

function pose(clip: TransformClip, seconds: number, single: boolean) {
  const { stream, dense, constant } = clip
  const time = single ? f(seconds) : seconds
  const index = single ? f(f(time - dense.start) * dense.rate) : (time - dense.start) * dense.rate
  const frame = Math.min(dense.frames - 1, Math.max(0, index))
  const left = Math.floor(frame)
  const right = Math.min(left + 1, dense.frames - 1)
  function component(index: number) {
    if (index < stream.length) return streamed(stream[index]!, time, single)
    index -= stream.length
    if (index >= dense.count) return constant[index - dense.count]!
    const a = dense.values[left * dense.count + index]!
    const b = dense.values[right * dense.count + index]!
    if (single) return f(a + f(f(b - a) * f(frame - left)))
    return a + (b - a) * (frame - left)
  }
  return clip.bindings.map(({ offset, channel }): Vector | Quaternion => {
    const x = component(offset),
      y = component(offset + 1),
      z = component(offset + 2)
    if (channel === 'rotation') {
      const w = component(offset + 3)
      // Sampling and assigning the Transform each normalize once. Merging
      // them shifts nearly straight limb solutions even at the same phase.
      return Object.freeze(
        single ? transformRotation(transformRotation([x, y, z, w])) : unit(x, y, z, w),
      )
    }
    if (![x, y, z].every(Number.isFinite)) throw new Error('Non-finite animation pose')
    return Object.freeze([x, y, z] as const)
  })
}

/** The object clock supplies elapsed seconds. Apply the state's rate and the
 * saved phase before wrapping, independently of presentation and seek order. */
export function animatorSampler(
  state: Pick<AnimatorState, 'clipId' | 'loop' | 'range' | 'speed'>,
  clip: TransformClip,
  normalizedTime: number,
  precision: 'continuous' | 'single' = 'continuous',
) {
  assertOrigin(state.range, clip.range)
  if (clip.id !== state.clipId || clip.loop !== state.loop) throw new Error('Stale Animator clip')
  const start = binary32(clip.start),
    end = binary32(clip.end)
  const duration = difference(end, start)
  if (duration.numerator <= 0n) throw new Error('Invalid animation duration')
  // Unity converts a saved state phase to clip seconds and back in binary32
  // before wrapping. A large loop count can change the fractional part here.
  // Project seeks apply this once on import. Native replay samples a new
  // phase each frame without feeding the rounded value back into its clock.
  const length = Math.fround(clip.end - clip.start)
  function phaseTime(phase: number) {
    checkBinary32(phase)
    const rounded = Math.fround(Math.fround(phase * length) / length)
    return scaleTime(duration, binary32(rounded))
  }
  const initial = phaseTime(normalizedTime)
  const rate = binary32(state.speed)
  const zero = rational(0n)
  function at(local: Rational) {
    const offset = clip.loop
      ? loopTime(local, zero, duration)
      : local.numerator < 0n
        ? zero
        : compareTime(local, duration) > 0
          ? duration
          : local
    const seconds = clip.start + progress(offset, duration) * (clip.end - clip.start)
    return Object.freeze(pose(clip, seconds, precision === 'single'))
  }
  let previous: { elapsed: Rational; values: ReturnType<typeof at> } | undefined
  function sample(elapsed: Rational) {
    if (previous?.elapsed === elapsed) return previous.values
    const values = at(addTime(initial, scaleTime(elapsed, rate)))
    previous = { elapsed, values }
    return values
  }
  let last: { phase: number; values: ReturnType<typeof at> } | undefined
  function normalized(phase: number) {
    if (last?.phase === phase) return last.values
    const values = at(phaseTime(phase))
    last = { phase, values }
    return values
  }
  return Object.assign(sample, { normalized })
}
