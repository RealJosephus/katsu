import { orderConstraints, type Constraint } from './constraints'
import { progress } from './curve'
import { trackSelection, type Mix, type PlaybackFrame } from './playback'
import { combine, property, type Property } from './property'
import { worldSolver, type WorldGraph, type WorldIssue } from './world'
import {
  addTime,
  compareTime,
  difference,
  loopTime,
  rational,
  scaleTime,
  type Rational,
} from './time'

export interface Clip {
  readonly start: Rational
  readonly end: Rational
  readonly offset?: Rational
  readonly speed?: Rational
  readonly loop?: { readonly start: Rational; readonly end: Rational }
  readonly fadeIn?: Rational
  readonly fadeOut?: Rational
  readonly mask?: readonly string[]
}

export type MotionPhase = 'guides' | 'update' | 'late'

export interface MotionTrack {
  readonly id: string
  readonly owner: string
  readonly target: string
  readonly group: string
  readonly stage: 'motion' | 'target' | 'override'
  readonly priority: number
  readonly sample: (time: Rational, phase?: MotionPhase) => Property | undefined
  /** Native Timeline records use the plugin cursor and binary32 key instants. */
  readonly timelineSample?: (time: Rational) => Property | undefined
  /** Absolute integral of a speed track. The last active replacement supplies elapsed time. */
  readonly integral?: (time: Rational) => Rational
  readonly clock?: { readonly target: string | null; readonly fallback: Rational }
  readonly enabled?: boolean
  readonly clip?: Clip
  readonly weight?: number
  readonly mode?: 'replace' | 'add' | 'step'
}

export interface Motion {
  readonly base?: ReadonlyMap<string, Property>
  readonly tracks: readonly MotionTrack[]
  readonly constraints?: readonly Constraint[]
  readonly world?: WorldGraph
}

export interface Contribution {
  readonly id: string
  readonly owner: string
  readonly stage: MotionTrack['stage'] | 'constraint'
  readonly priority: number
  readonly time: Rational
  readonly weight: number
  readonly value: Property
}

export interface MotionPass {
  readonly phase: MotionPhase
  /** Reuse already solved local writes while moving their sources to a later phase. */
  readonly held?: (
    id: string,
    target: string,
    prior: Contribution | undefined,
  ) => Property | undefined
}

export interface MotionIssue {
  readonly id: string
  readonly target: string
  readonly reason: WorldIssue['reason'] | 'missing-base' | 'missing-motion' | 'missing-switch'
  readonly path?: readonly string[]
}

const zero = rational(0n)
const one = rational(1n)

function clipTime(clip: Clip) {
  const { start, end, speed = one, offset = zero, loop, fadeIn, fadeOut } = clip
  if (compareTime(start, end) >= 0 || !speed.denominator)
    throw new RangeError('Invalid clip interval or rate')
  if (loop && compareTime(loop.start, loop.end) >= 0) throw new RangeError('Invalid clip loop')
  for (const fade of [fadeIn, fadeOut])
    if (fade && (fade.numerator < 0n || compareTime(fade, difference(end, start)) > 0))
      throw new RangeError('Invalid clip fade')
  return (time: Rational) => {
    if (compareTime(time, start) < 0 || compareTime(time, end) >= 0) return
    const elapsed = difference(time, start)
    const source = addTime(offset, scaleTime(elapsed, speed))
    const remaining = difference(end, time)
    let weight = 1
    if (fadeIn && compareTime(elapsed, fadeIn) < 0) weight *= progress(elapsed, fadeIn)
    if (fadeOut && compareTime(remaining, fadeOut) < 0) weight *= progress(remaining, fadeOut)
    return { time: loop ? loopTime(source, loop.start, loop.end) : source, weight }
  }
}

function priority(a: MotionTrack | Constraint, b: MotionTrack | Constraint) {
  return a.priority - b.priority
}

/** Compile one revision. Multiple cameras, visibility lists and passes read the same result. */
export function createMotion(input: Motion, mix: Mix = {}, world = input.world) {
  const ids = new Set<string>()
  const base = new Map<string, Property>()
  for (const [id, value] of input.base ?? []) base.set(id, property(value))
  function validate(writer: Constraint | MotionTrack) {
    if (!writer.id || !writer.owner || !writer.target || ids.has(writer.id))
      throw new Error('Invalid or duplicate writer ' + writer.id)
    ids.add(writer.id)
    const weight = writer.weight ?? 1
    if (!Number.isFinite(writer.priority) || !(weight >= 0 && weight <= 1))
      throw new RangeError('Invalid priority or weight for ' + writer.id)
  }
  const selection = trackSelection(mix)
  const tracks = input.tracks.toSorted(priority).map((track) => {
    validate(track)
    const clip = track.clip && clipTime(track.clip)
    const status =
      track.enabled === false
        ? 'disabled'
        : track.clip?.mask && !track.clip.mask.includes(track.group)
          ? 'masked'
          : selection(track.id)
    return { track: { ...track }, clip, status }
  })
  const rates = new Map<string, (time: Rational) => Rational>()
  for (const { track, status } of tracks) {
    if (!track.integral || status !== 'active' || track.weight === 0) continue
    if (
      track.clip ||
      track.clock ||
      (track.weight ?? 1) !== 1 ||
      (track.mode ?? 'replace') !== 'replace' ||
      track.stage !== 'target'
    )
      throw new Error('Expected an absolute speed track at ' + track.id)
    rates.set(track.target, track.integral)
  }
  const links = (input.constraints ?? []).map((link) => ({ ...link })).sort(priority)
  for (const link of links) {
    validate(link)
    if (!link.source) throw new Error('Missing constraint source')
  }
  for (const link of world?.links ?? []) validate(link)
  for (const node of world?.nodes ?? [])
    if (node.scaleGuide) validate({ ...node.scaleGuide, target: node.scale })
  const solve = world && worldSolver(world)

  let previous: readonly Constraint[] = []
  let order = orderConstraints(previous)

  function evaluate(frame: PlaybackFrame, pass?: MotionPass) {
    const values = new Map(base)
    const writes = new Map<string, Contribution[]>()
    const issues: MotionIssue[] = []
    function apply(
      writer: MotionTrack | Constraint,
      time: Rational,
      value: Property,
      weight: number,
    ) {
      const { id, owner, priority, target } = writer
      const stage = 'stage' in writer ? writer.stage : 'constraint'
      const mode = 'mode' in writer ? writer.mode : undefined
      const original = values.get(target)
      if (
        original !== undefined &&
        (typeof original !== typeof value ||
          (typeof original === 'object' &&
            typeof value === 'object' &&
            original.length !== value.length))
      )
        throw new Error('Incompatible writes to ' + target)
      if (weight !== 1 || mode === 'add') {
        if (original === undefined) {
          issues.push({ id, target, reason: 'missing-base' })
          return
        }
        value = combine(original, value, weight, mode === 'add')
      }
      const result = property(value)
      values.set(target, result)
      const list = writes.get(target) ?? []
      list.push(Object.freeze({ id, owner, stage, priority, time, weight, value: result }))
      writes.set(target, list)
    }

    const elapsed = new Map<NonNullable<MotionTrack['clock']>, Rational>()
    function localTime(clock: NonNullable<MotionTrack['clock']>) {
      const prior = elapsed.get(clock)
      if (prior) return prior
      const integral = clock.target !== null ? rates.get(clock.target) : undefined
      const time = integral ? integral(frame.time) : scaleTime(frame.time, clock.fallback)
      elapsed.set(clock, time)
      return time
    }

    function sample(stage: MotionTrack['stage']) {
      for (const { track, clip, status } of tracks) {
        if (track.stage !== stage || status !== 'active') continue
        const native = frame.timelineTime === undefined ? undefined : track.timelineSample
        const time = native ? frame.timelineTime : track.clock ? localTime(track.clock) : frame.time
        if (time == null) continue
        const local = clip ? clip(time) : { time, weight: 1 }
        if (!local) continue
        // A switch changes on the cut, independently of fades on continuous channels.
        const weight =
          track.mode === 'step' && track.weight !== 0 ? 1 : (track.weight ?? 1) * local.weight
        if (!weight) continue
        const value = native ? native(local.time) : track.sample(local.time, pass?.phase)
        if (value === undefined) {
          issues.push({ id: track.id, target: track.target, reason: 'missing-motion' })
          continue
        }
        apply(track, local.time, value, weight)
      }
    }

    sample('motion')
    sample('target')
    const active = links.filter(({ id, target, gate, enabled, weight }) => {
      if (weight === 0 || enabled === false) return false
      if (gate === undefined) return true
      const flag = values.get(gate)
      if (typeof flag === 'boolean') return flag
      issues.push({ id, target, reason: 'missing-switch' })
      return false
    })
    if (active.length !== previous.length || active.some((c, i) => c !== previous[i])) {
      order = orderConstraints(active)
      previous = active
    }
    for (const {
      link: { id, target },
      path,
    } of order.conflicts)
      issues.push({ id, target, reason: 'cycle', path })
    for (const link of order.ordered) {
      const value = values.get(link.source)
      if (value === undefined) {
        issues.push({ id: link.id, target: link.target, reason: 'missing-input' })
        continue
      }
      apply(link, frame.time, link.transform ? link.transform(value) : value, link.weight ?? 1)
    }
    if (solve) {
      const held = pass?.held
      for (const issue of solve(
        values,
        (link, target, value) => apply({ ...link, target }, frame.time, value, 1),
        held && ((id, target) => held(id, target, writes.get(target)?.at(-1))),
      ))
        issues.push(issue)
    }
    sample('override')
    for (const list of writes.values()) Object.freeze(list)
    return Object.freeze({
      frame,
      usesProgram: (program: Motion) => program === input,
      issues: Object.freeze(issues),
      value: (target: string) => values.get(target),
      contributions: (target: string): readonly Contribution[] => writes.get(target) ?? [],
      writer: (target: string) => writes.get(target)?.at(-1),
    })
  }
  let last: ReturnType<typeof evaluate> | undefined
  let lastPass: MotionPass | undefined
  return {
    tracks: tracks.map(({ track, status }) => ({ id: track.id, status })),
    sample(frame: PlaybackFrame, pass?: MotionPass) {
      if (last?.frame !== frame || lastPass !== pass) {
        last = evaluate(frame, pass)
        lastPass = pass
      }
      return last
    },
  }
}

export type MotionFrame = ReturnType<ReturnType<typeof createMotion>['sample']>
