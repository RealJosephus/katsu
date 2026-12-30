import type { StudioRouteControls } from '../formats/studio/routes'
import type { MotionPhase } from './motion'
import type { StudioMount } from './studioRig'
import { studioStoppedRoute, type StudioRouteGuide } from './studioRoute'
import {
  bindRouteGuides,
  studioRoutePlayback,
  studioRouteStart,
  type StudioRouteFrame,
  type StudioRouteGuides,
} from './studioRoutePlayback'
import { studioRouteScales, type StudioRouteScales } from './studioRouteScale'
import type { StudioRouteBasis } from './studioRouteSpace'
import { compareTime, frameTime, rational, type Rate, type Rational } from './time'

export interface StudioRouteStep {
  /** Absolute project stamp. Native delta may be zero even at a later stamp. */
  readonly time: Rational
  readonly seconds: number
  /** Effective before movement at this stamp. Play restarts from the first guide. */
  readonly command?: 'play' | 'pause' | 'resume' | 'stop' | 'reset'
  /** A native stop issued between Update and LateUpdate cancels the pending look. */
  readonly afterUpdate?: 'stop' | 'reset'
  /** Evaluated world basis of the route and local transforms of its guides. */
  readonly parent?: StudioRouteBasis
  readonly scales?: StudioRouteScales
  readonly guides?: StudioRouteGuides
  /** A direct seek or a parent reset can change the pose after movement. */
  readonly lateParent?: StudioRouteBasis
  readonly lateGuides?: StudioRouteGuides
}

/** Fixed-cadence source updates, including the launch step at the origin. */
export function* studioRouteSteps(
  count: number,
  rate: Rate,
  origin?: Rational,
): Generator<StudioRouteStep> {
  if (!Number.isSafeInteger(count) || count <= 0)
    throw new RangeError('Invalid Studio route frame count')
  const interval = frameTime(1n, rate)
  const seconds = Math.fround(Number(interval.numerator) / Number(interval.denominator))
  if (!(seconds > 0 && Number.isFinite(seconds)))
    throw new RangeError('Invalid Studio route frame interval')
  for (let i = 0; i < count; i++) yield { time: frameTime(BigInt(i), rate, origin), seconds }
}

type Sample = Pick<StudioMount, 'position' | 'rotation'>

/** Compile chronological native steps once. A seek holds the last completed
 * source pose, so reverse playback and additional cameras never advance a tween. */
export function studioRouteMotion(
  root: StudioMount,
  controls: StudioRouteControls,
  steps: Iterable<StudioRouteStep> | ((start: StudioRouteGuide) => Iterable<StudioRouteStep>),
  phase: 'update' | 'late' = 'late',
) {
  const branch = studioStoppedRoute(root, controls, 'reset')
  const { points, childRoot: rest } = branch
  const { loop, orient, active } = controls
  const geometryAt = bindRouteGuides(points)
  const scales =
    root.parent === null
      ? studioRouteScales(root.rotation, studioRouteStart(points[0]!))
      : undefined
  const samples: { time: Rational; update: Sample; late: Sample }[] = []
  let frame: StudioRouteFrame | undefined
  const start = points[0]!
  for (const step of typeof steps === 'function' ? steps(start) : steps) {
    const { seconds, command, parent, guides, lateGuides } = step
    const time = rational(step.time.numerator, step.time.denominator)
    if (samples.length && compareTime(time, samples.at(-1)!.time) <= 0)
      throw new RangeError('Studio route steps must increase')
    if (!Number.isFinite(Math.fround(seconds)) || seconds < 0)
      throw new RangeError('Invalid Studio route step')
    if (root.parent !== null && !parent)
      throw new Error('Missing world basis for nested Studio route')
    // Supplied world bases carry their own scale compensation. In a standalone
    // sequence even a stopped or zero-delta tick runs the native guide pass.
    const early = guides?.get(root.id)
    const final = lateGuides?.get(root.id)
    const basis = parent ?? (early ? { ...root, ...early } : root)
    const finalBasis = step.lateParent ?? parent ?? (final ? { ...root, ...final } : basis)
    const automatic = scales?.(
      (lateGuides ?? guides)?.get(start.point.id)?.rotation,
      finalBasis.rotation,
    )
    const geometry = geometryAt(basis, guides, parent ? step.scales : automatic)
    if (!frame) {
      const launch = command === 'play' || (active && command !== 'stop' && command !== 'reset')
      frame = studioRoutePlayback(
        { ...geometry, points, loop, orient },
        launch,
        command === 'pause' ? 0 : seconds,
      )
      if (command === 'pause') frame = frame.pause()
      if (command === 'stop') frame = frame.stop(false, geometry)
    } else {
      switch (command) {
        case 'play':
          frame = frame.play(seconds, geometry)
          break
        case 'stop':
        case 'reset':
          frame = frame.stop(command === 'reset', geometry)
          break
        case 'pause':
          frame = frame.pause()
          break
        case 'resume':
          frame = frame.resume().advance(seconds, geometry)
          break
        default:
          frame = frame.advance(seconds, geometry)
      }
    }
    if (step.afterUpdate) frame = frame.stop(step.afterUpdate === 'reset', geometry, 'update')
    if (frame.followsStart && (lateGuides || step.lateParent)) {
      const reset = geometryAt(finalBasis, lateGuides ?? guides, parent ? undefined : automatic)
      frame = frame.stop(true, reset, 'update')
    }
    const late = { position: frame.localPosition, rotation: frame.localRotation }
    const update =
      frame.status === 'paused'
        ? late
        : {
            position: frame.beforePosition,
            rotation: frame.beforeLook,
          }
    samples.push({ time, update, late })
  }
  if (!samples.length) throw new Error('Missing Studio route steps')
  function route(time: Rational, pass: MotionPhase = phase): Sample {
    let lo = 0,
      hi = samples.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (compareTime(samples[mid]!.time, time) <= 0) lo = mid + 1
      else hi = mid
    }
    // The Timeline Update postfix runs before the tween's movement subscription.
    // It reads the previous native step, even on a seek from a distant frame.
    if (pass === 'guides') return lo > 1 ? samples[lo - 2]!.late : rest
    return lo ? samples[lo - 1]![pass] : rest
  }
  const childRoot = { ...rest, route }
  const mounts = branch.mounts.map((m) => (m === rest ? childRoot : m))
  return { ...branch, childRoot, mounts }
}
