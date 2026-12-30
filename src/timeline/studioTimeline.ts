import { binary32 } from './animator'
import type { PlaybackFrame } from './playback'
import type { Rational } from './time'

export interface StudioTimelineClock {
  readonly playing: boolean
  readonly startTime: number
  readonly playbackTime: number
  /** Unity's scaled absolute time, supplied at Update. */
  update(now: number): StudioTimelineClock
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

/** Preserve the plugin clock independently of the project cursor and native
 * route deltas. A paused or freshly loaded scene may have no interpolation yet. */
export function studioTimelineClock(seconds: number, origin = 0): StudioTimelineClock {
  const duration = stamp(seconds)
  if (duration <= 0) throw new RangeError('Invalid Studio Timeline duration')
  function state(
    now: number,
    playing: boolean,
    startTime: number,
    playbackTime: number,
    sampled: Rational | null,
  ): StudioTimelineClock {
    function pause() {
      return playing ? state(now, false, startTime, playbackTime, sampled) : current
    }
    const current: StudioTimelineClock = {
      playing,
      startTime,
      playbackTime,
      pause,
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
        return Object.freeze({ ...project, timelineTime: sampled })
      },
    }
    return Object.freeze(current)
  }
  return state(stamp(origin), false, 0, 0, null)
}
