import type { StudioRouteControls } from '../formats/studio/routes'
import { createMotion, type MotionFrame } from './motion'
import type { Mix, PlaybackFrame } from './playback'
import type { studioMotion } from './studio'
import { studioAnimatorTracks } from './studioAnimator'
import {
  beginStudioConstraints,
  studioSwitchPlayback,
  type StudioNativeStep,
  type StudioSwitchStep,
} from './studioConstraintEdits'
import type { mountStudioMotion, StudioMount } from './studioRig'
import { studioRouteInputs, type StudioRouteCommand } from './studioRouteInputs'
import { studioRouteMotion } from './studioRouteMotion'
import {
  studioRouteBranches,
  studioRouteTracks,
  type StudioRouteEvent,
  type StudioRouteEvents,
} from './studioRouteTracks'
import { studioDeltaTime, studioTimelineClock, type StudioTimelineClock } from './studioTimeline'
import { compareTime, rational, type Rational } from './time'
import { isTimeScale, type Attributes, type TimelineTrack } from './xml'

// Both plugins register their scene records through delayed coroutines.
// The synchronous LoadScene call is frame zero.
const constraintLoad = 8
const timelineLoad = 20

export interface StudioSceneTick {
  readonly time: Rational
  readonly unscaledSeconds: number
  /** Optional absolute scaled Unity stamp. Without one the sequence owns its clock. */
  readonly now?: number
  /** Commands addressed to the loaded Timeline, after Update. */
  readonly timeline?: 'play' | 'pause' | { readonly seek: number }
}

export interface StudioSceneStep {
  readonly time: Rational
  readonly seconds: number
  readonly at: PlaybackFrame
  readonly seek?: PlaybackFrame
  readonly late?: PlaybackFrame
  readonly clock: StudioTimelineClock | null
}

export interface StudioSceneFrame {
  readonly step: StudioSceneStep
  readonly update: MotionFrame
  readonly command: MotionFrame
  readonly frame: MotionFrame
  readonly constraints: StudioSwitchStep | null
}

interface NativeScene {
  readonly root: Attributes
  readonly tracks: readonly TimelineTrack[]
  readonly objects?: readonly { readonly kind: number }[]
}

function clockSource({ root, tracks }: NativeScene) {
  let duration = root.duration
  if (duration === undefined) {
    let end = 0
    for (const track of tracks)
      for (const key of track.keys) end = Math.max(end, Math.fround(Number(key.sourceTime)))
    duration = String(end || 10)
  }
  return { timelineRoot: { ...root, duration }, timeScales: tracks.filter(isTimeScale) }
}

/** Cold Studio load. Build route branches before mounting the program.
 * Replay uses the same chronological sequence for constraints and plugin events. */
export function studioScenePlayback(
  source: NativeScene,
  ticks: Iterable<StudioSceneTick>,
  selection: Mix = {},
  pass: 'guides' | 'expressions' = source.objects?.some((o) => o.kind === 0)
    ? 'expressions'
    : 'guides',
) {
  const mix = { muted: [...(selection.muted ?? [])], solo: [...(selection.solo ?? [])] }
  const steps: StudioSceneStep[] = []
  let previous = { scale: 1 }
  let clock: StudioTimelineClock | null = null
  let elapsed = 0
  for (const tick of ticks) {
    const index = steps.length
    const time = Object.freeze(rational(tick.time.numerator, tick.time.denominator))
    if (index && compareTime(time, steps[index - 1]!.time) <= 0)
      throw new RangeError('Studio scene steps must increase')
    const seconds = studioDeltaTime(tick.unscaledSeconds, previous)
    const next = tick.now ?? (index ? elapsed + seconds : 0)
    if (!Number.isFinite(Math.fround(next)) || next < elapsed)
      throw new RangeError('Invalid Studio scene clock')
    elapsed = next
    if (index === timelineLoad) clock = studioTimelineClock(clockSource(source), elapsed, mix)
    else if (clock) clock = clock.update(elapsed)
    const project = Object.freeze({ time, revision: 0, scale: 1, writer: null, timelineTime: null })
    const at = clock?.frame(project) ?? project
    let seek: PlaybackFrame | undefined
    if (tick.timeline !== undefined) {
      if (!clock) throw new Error('Studio Timeline records have not loaded')
      if (tick.timeline === 'play') clock = clock.play()
      else if (tick.timeline === 'pause') clock = clock.pause()
      else {
        const adjusted = clock.seek(tick.timeline.seek)
        if (adjusted !== clock) seek = adjusted.frame(project)
        clock = adjusted
      }
    }
    const final: StudioTimelineClock | null =
      pass === 'expressions' && clock ? clock.after() : clock
    const late = final && final !== clock ? final.frame(project) : undefined
    clock = final
    previous = late ?? seek ?? at
    steps.push(
      Object.freeze({ time, seconds, at, clock, ...(seek && { seek }), ...(late && { late }) }),
    )
  }
  if (!steps.length) throw new Error('Missing Studio scene steps')

  function* replay(mounted: ReturnType<typeof mountStudioMotion>): Generator<StudioSceneFrame> {
    const program = mounted.animators.size
      ? {
          ...mounted,
          tracks: studioAnimatorTracks(mounted.tracks, mounted.animators, steps, mix),
        }
      : mounted
    if (program.constraintPass !== pass) throw new Error('Mismatched Studio expression pass')
    const initial = createMotion(program, mix, { ...program.world, links: [] })
    let constraints: StudioSwitchStep | null = null
    for (const [index, step] of steps.entries()) {
      const { at, seek, late } = step
      if (!constraints) {
        const update = initial.sample(at, { phase: 'update' })
        if (index === constraintLoad) {
          const state = beginStudioConstraints(program, at, mix, 'update')
          // Registration occurs after the Update postfix. An active expression
          // can still run the late pass in the registration frame itself.
          constraints = studioSwitchPlayback(
            state,
            at,
            mix,
            state.constraintPass === 'guides'
              ? { phase: 'late', held: () => undefined }
              : { phase: 'late' },
          )
        }
        const frame = constraints?.frame ?? initial.sample(at, { phase: 'late' })
        yield { step, update, command: update, frame, constraints }
      } else {
        const result: StudioNativeStep = constraints.advanceNative(at, seek, late)
        constraints = result
        yield {
          step,
          update: result.update,
          command: result.command,
          frame: result.frame,
          constraints,
        }
      }
    }
  }
  function route(
    root: StudioMount,
    controls: StudioRouteControls,
    bound: ReturnType<typeof studioMotion>,
    event?: (step: StudioSceneStep, index: number) => StudioRouteEvent | undefined,
  ) {
    return studioRouteMotion(root, controls, (start) =>
      studioRouteTracks(root, start, bound, steps, mix, event),
    )
  }
  function routes(
    controls: ReadonlyMap<number, StudioRouteControls>,
    bound: ReturnType<typeof studioMotion>,
    event?: StudioRouteEvents,
  ) {
    return studioRouteBranches(controls, bound, steps, mix, event)
  }
  /** Supply the independent upstream mounts for constraints targeting a route. */
  function drivenRoute(
    root: StudioMount,
    controls: StudioRouteControls,
    bound: ReturnType<typeof studioMotion>,
    sources: readonly StudioMount[],
    event?: (step: StudioSceneStep, index: number) => StudioRouteCommand | undefined,
  ) {
    return studioRouteMotion(root, controls, (start) =>
      studioRouteInputs(root, start, bound, sources, pass, replay, event),
    )
  }
  return { steps: Object.freeze(steps), route, routes, drivenRoute, replay }
}
