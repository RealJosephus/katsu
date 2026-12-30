import { expect, it } from 'vitest'
import { decimalTime, rational, readTimeline } from '../../src/timeline'
import { binary32 } from '../../src/timeline/animator'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'
import { studioTimelineClock } from '../../src/timeline/studioTimeline'

it('reconstructs the cursor from scaled host stamps across pauses, seeks and wraps', () => {
  const initial = studioTimelineClock(2, 17)
  const project = createPlayback().seek(rational(9n))
  expect(initial.seek(0)).toBe(initial)
  expect(initial.play().frame(project).timelineTime).toBeNull()
  const tick = initial.play().update(17.2)
  expect(tick.playbackTime).toBe(Math.fround(17.2) - 17)
  expect(tick.frame(project)).toEqual({ ...project, timelineTime: binary32(tick.playbackTime) })
  const held = tick.play().update(1024)
  expect(held.playing).toBe(false)
  expect(held.pause()).toBe(held)
  expect(held.playbackTime).toBe(tick.playbackTime)
  const seek = held.seek(1.95)
  expect(seek.startTime).toBe(Math.fround(1024 - Math.fround(1.95)))
  expect(seek.seek(1.95)).toBe(seek)
  expect(seek.update(1025).playing).toBe(false)
  const resumed = seek.update(1025).play()
  expect(resumed.startTime).toBe(Math.fround(1025 - Math.fround(1.95)))
  const wrapped = resumed.update(1025.25)
  expect(wrapped.playbackTime).toBe(1025.25 - resumed.startTime - 2)
  expect(wrapped.update(1037.25).playbackTime).toBe(wrapped.playbackTime)
  expect(resumed.seek(2).playbackTime).toBe(2)
  expect(resumed.seek(2).update(1025).playbackTime).toBe(0)
  expect(tick.update(20).playbackTime).toBe(1)
  expect(() => held.update(1023)).toThrow('backwards')
  expect(() => initial.seek(Infinity)).toThrow('timestamp')
  expect(() => studioTimelineClock(1e-50)).toThrow('duration')
  expect(() => studioTimelineClock(1, NaN)).toThrow('timestamp')
})

function objectSwitch(instant: string) {
  const { tracks } = readTimeline(
    new TextEncoder().encode(
      '<root><interpolable owner="Timeline" id="objectEnabled" objectIndex="0">' +
        '<keyframe time="0" value="false"/><keyframe time="' +
        instant +
        '" value="true"/>' +
        '</interpolable></root>',
    ),
  )
  return studioMotion(tracks, { sceneId: 'clock', objects: [{ key: 1, kind: 3 }] }).tracks[0]!
}

it('keeps exact authored instants and rounds both sides only during native interpolation', () => {
  const toggle = objectSwitch('0.53')
  const motion = createMotion({
    tracks: [
      toggle,
      {
        id: 'local',
        owner: 'project',
        target: 'x',
        stage: 'motion',
        priority: 0,
        group: 'local',
        sample: (t) => Number(t.numerator),
      },
    ],
  })
  const player = createPlayback()
  const project = player.seek(rational(13n))
  const clock = studioTimelineClock(2)
  expect(motion.sample(clock.frame(project)).writer(toggle.target)).toBeUndefined()
  const seek = clock.seek(0.53)
  const cut = seek.frame(project)
  expect(Math.fround(0.53)).toBeLessThan(0.53)
  expect(motion.sample(cut).writer(toggle.target)).toMatchObject({
    time: binary32(Math.fround(0.53)),
    value: true,
  })
  expect(motion.sample(cut).value('x')).toBe(13)
  expect(motion.sample(player.seek(cut.timelineTime!)).value(toggle.target)).toBe(false)
  expect(motion.sample(player.seek(decimalTime('0.53'))).value(toggle.target)).toBe(true)
  expect(motion.sample(seek.update(14).frame(player.seek(rational(14n)))).value('x')).toBe(14)
})
