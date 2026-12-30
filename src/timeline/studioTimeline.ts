import { binary32 } from './animator'
import {
  playbackClock,
  type ClockSource,
  type Mix,
  type Playback,
  type PlaybackFrame,
} from './playback'
import { studioTimeScaleSampler } from './studioCurve'
import type { Rational } from './time'

export interface StudioTimelineClock {
  readonly playing: boolean
  readonly startTime: number
  readonly playbackTime: number
  readonly tracks: Playback['tracks']
  /** Unity's scaled absolute time, supplied at Update. */
  update(now: number): StudioTimelineClock
  /** An expression callback can interpolate before the first playing Update. */
  after(): StudioTimelineClock
  /** Play is a toggle. Resuming establishes a new time origin. */
  play(): StudioTimelineClock
  pause(): StudioTimelineClock
  seek(seconds: number): StudioTimelineClock
  frame(project: PlaybackFrame): PlaybackFrame
}

function stamp(value: number) {
  const time = Math.fround(value)
  if (!Number.isFinite(time)) throw new RangeError('Invalid Studio timestamp')
  return time
}

/** Time.deltaTime consumes the scale left by the preceding frame. */
export function studioDeltaTime(unscaled: number, previous: Pick<PlaybackFrame, 'scale'>) {
  if (unscaled < 0 || previous.scale < 0) throw new RangeError('Negative Studio time step')
  return stamp(stamp(unscaled) * stamp(previous.scale))
}

/** Preserve the plugin clock independently of the project cursor and native
 * route deltas. A paused or freshly loaded scene may have no interpolation yet. */
export function studioTimelineClock(
  source: number | ClockSource,
  origin = 0,
  mix: Mix = {},
): StudioTimelineClock {
  const duration = stamp(
    typeof source === 'number' ? source : Number(source.timelineRoot?.duration),
  )
  if (duration <= 0) throw new RangeError('Invalid Studio Timeline duration')
  const clock =
    typeof source === 'number' ? undefined : playbackClock(source, studioTimeScaleSampler)
  const selected = clock?.select(mix)
  function state(
    now: number,
    playing: boolean,
    startTime: number,
    playbackTime: number,
    sampled: Rational | null,
  ): StudioTimelineClock {
    const speed = selected && sampled ? selected.sample(sampled, 0) : undefined
    function pause() {
      return playing ? state(now, false, startTime, playbackTime, sampled) : current
    }
    const current: StudioTimelineClock = {
      playing,
      startTime,
      playbackTime,
      tracks: selected?.tracks ?? [],
      pause,
      after() {
        return playing && !sampled
          ? state(now, true, startTime, playbackTime, Object.freeze(binary32(playbackTime)))
          : current
      },
      play() {
        return playing
          ? pause()
          : state(now, true, stamp(now - playbackTime), playbackTime, sampled)
      },
      seek(seconds) {
        const time = stamp(seconds)
        if (time === playbackTime) return current
        return state(now, playing, stamp(now - time), time, Object.freeze(binary32(time)))
      },
      update(value) {
        const next = stamp(value)
        if (next < now) throw new RangeError('Studio clock moved backwards')
        if (!playing) return state(next, false, startTime, playbackTime, sampled)
        const time = stamp(stamp(next - startTime) % duration)
        return state(next, true, startTime, time, Object.freeze(binary32(time)))
      },
      frame(project) {
        return Object.freeze({
          ...project,
          timelineTime: sampled,
          ...(clock && {
            scale: stamp(speed?.scale ?? clock.fallback),
            writer: speed?.writer ?? null,
          }),
        })
      },
    }
    return Object.freeze(current)
  }
  return state(stamp(origin), false, 0, 0, null)
}
