import { timeScaleSampler } from './curve'
import {
  addTime,
  compareTime,
  decimalTime,
  difference,
  frameTime,
  loopTime,
  rational,
  scaleTime,
  type Rate,
  type Rational,
} from './time'
import { checkedFloat, isTimeScale, type Attributes, type TimelineTrack } from './xml'

export interface Mix {
  readonly muted?: readonly string[]
  readonly solo?: readonly string[]
}

/** Solo is local to the group being mixed. It never gives a disabled source write access. */
export function trackSelection(mix: Mix) {
  const muted = new Set(mix.muted)
  const solo = new Set(mix.solo)
  return (id: string) => {
    if (muted.has(id)) return 'muted'
    if (solo.size && !solo.has(id)) return 'excluded'
    return 'active'
  }
}

export function enabled(attributes: Attributes) {
  const flag = attributes.enabled
  if (flag === undefined || flag === 'true' || flag === '1') return true
  if (flag === 'false' || flag === '0') return false
  throw new Error('Invalid Timeline enabled flag')
}

export interface ClockSource {
  readonly timelineRoot?: Attributes
  readonly timeScales?: readonly TimelineTrack[]
}

export interface PlaybackFrame {
  readonly time: Rational
  /** Omitted for project sampling. Null until the first native interpolation. */
  readonly timelineTime?: Rational | null
  readonly revision: number
  readonly scale: number
  readonly writer: string | null
}

const zero = rational(0n)

export function playbackClock(source: ClockSource, sampler = timeScaleSampler) {
  const { duration, timeScale } = source.timelineRoot ?? {}
  const end = duration === undefined ? undefined : decimalTime(duration)
  if (end && end.numerator <= 0n) throw new RangeError('Invalid playback duration')
  if (timeScale !== undefined) decimalTime(timeScale)
  const fallback = checkedFloat(Number(timeScale ?? 1))
  const ids = new Set<string>()
  const tracks = (source.timeScales ?? []).map((track) => {
    const { id } = track
    if (!isTimeScale(track) || !id || ids.has(id)) throw new Error('Invalid clock track ' + id)
    ids.add(id)
    try {
      if (!enabled(track.attributes)) return { id, status: 'disabled' as const }
      if (!track.keys.length) return { id, status: 'empty' as const }
      return { id, sample: sampler(track) }
    } catch (error) {
      return { id, status: 'invalid' as const, reason: String(error) }
    }
  })
  function select(mix: Mix) {
    const status = trackSelection(mix)
    const active = tracks.filter((t) => t.sample && status(t.id) === 'active')
    // Native timeScale is a single property. Do not silently choose between duplicate tracks.
    const writer = active.length === 1 ? active[0]! : undefined
    const reports = tracks.map((track) => {
      if (track.status) return Object.freeze(track)
      const state = status(track.id)
      return Object.freeze({
        id: track.id,
        status: state === 'active' && !writer ? 'conflict' : state,
      })
    })
    return {
      tracks: Object.freeze(reports),
      sample(time: Rational, revision: number): PlaybackFrame {
        const scale = checkedFloat(writer?.sample?.(time) ?? fallback)
        return Object.freeze({
          time: Object.freeze(time),
          revision,
          scale,
          writer: writer?.id ?? null,
        })
      },
    }
  }
  return { end, fallback, select }
}

/**
 * Only the transport advances time. A tick consumes the interval since the previous
 * absolute host timestamp at the scale written by the previous evaluation. Direct
 * seeks and frame sampling use project seconds, independent of the playback speed.
 */
export function createPlayback(source: ClockSource = {}) {
  let input = playbackClock(source)
  let mix: Mix = {}
  let selected = input.select(mix)
  let revision = 0
  let frame = selected.sample(zero, revision)
  let last: Rational | undefined
  let speed = rational(1n)

  function setTime(time: Rational) {
    if (compareTime(time, frame.time) !== 0) frame = selected.sample(time, revision)
    return frame
  }
  function seek(time: Rational) {
    const result = setTime(rational(time.numerator, time.denominator))
    last = undefined
    return result
  }
  function configure(next: typeof input, selection: Mix) {
    const nextGroup = next.select(selection)
    const nextFrame = nextGroup.sample(frame.time, revision + 1)
    input = next
    mix = selection
    selected = nextGroup
    revision++
    frame = nextFrame
    return frame
  }
  return {
    get current() {
      return frame
    },
    get tracks() {
      return selected.tracks
    },
    get playing() {
      return last !== undefined
    },
    revise(next: ClockSource) {
      return configure(playbackClock(next), mix)
    },
    mix(next: Mix) {
      return configure(input, { muted: [...(next.muted ?? [])], solo: [...(next.solo ?? [])] })
    },
    seek,
    seekFrame(index: bigint, rate: Rate, origin?: Rational) {
      return seek(frameTime(index, rate, origin))
    },
    step(count: bigint, rate: Rate) {
      return seek(frameTime(count, rate, frame.time))
    },
    play(stamp: Rational, rate = rational(1n)) {
      if (last) throw new Error('Playback already running')
      const start = rational(stamp.numerator, stamp.denominator)
      speed = rational(rate.numerator, rate.denominator)
      last = start
    },
    pause() {
      last = undefined
    },
    tick(stamp: Rational) {
      if (!last) return frame
      const now = rational(stamp.numerator, stamp.denominator)
      const interval = difference(now, last)
      if (interval.numerator < 0n) throw new RangeError('Playback timestamp moved backwards')
      if (!interval.numerator) return frame
      const scale = decimalTime(String(frame.scale))
      const time = addTime(frame.time, scaleTime(scaleTime(interval, speed), scale))
      const result = setTime(input.end ? loopTime(time, zero, input.end) : time)
      last = now
      return result
    },
  }
}

export type Playback = ReturnType<typeof createPlayback>
