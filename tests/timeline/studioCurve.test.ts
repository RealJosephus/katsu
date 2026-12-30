import { expect, it } from 'vitest'
import { readTimeline } from '../../src/timeline'
import { createPlayback } from '../../src/timeline/playback'
import { studioCurve } from '../../src/timeline/studioCurve'
import { studioDeltaTime, studioTimelineClock } from '../../src/timeline/studioTimeline'

const keys = [
  { time: 0, value: 0, inTangent: 0, outTangent: 1.75 },
  { time: 0.375, value: 0.65, inTangent: -1.3, outTangent: 0.37 },
  { time: 1, value: 1, inTangent: 2.55, outTangent: 0 },
]

it('evaluates native piecewise Hermite coefficients with separate incoming and outgoing slopes', () => {
  const curve = studioCurve(keys)
  expect([-0.2, 0.03, 0.22, 0.33, 0.375, 0.41, 0.731, 0.88, 1.3].map(curve)).toEqual([
    0,
    0.05912080034613609,
    0.5437806248664856,
    0.6777847409248352,
    Math.fround(0.65),
    0.6599919199943542,
    0.6631519198417664,
    0.7733590006828308,
    1,
  ])
  expect(studioCurve([])(0.3)).toBe(Math.fround(0.3))
  expect(studioCurve([keys[1]!])(0.7)).toBe(Math.fround(0.65))
  const hold = studioCurve([keys[0]!, { ...keys[1]!, inTangent: Infinity }])
  expect(hold(0.374)).toBe(0)
  expect(hold(0.375)).toBe(Math.fround(0.65))
  expect(() => studioCurve([keys[1]!, { ...keys[1]!, time: 0.375000001 }])).toThrow('Ambiguous')
})

function input(end = '1') {
  const { root, tracks } = readTimeline(
    new TextEncoder().encode(
      '<root duration="2" timeScale="0.75"><interpolable owner="Timeline" id="timeScale">' +
        '<keyframe time="0" value="0">' +
        keys
          .map(
            (p) =>
              '<curveKeyframe time="' +
              p.time +
              '" value="' +
              p.value +
              '" inTangent="' +
              p.inTangent +
              '" outTangent="' +
              p.outTangent +
              '"/>',
          )
          .join('') +
        '</keyframe><keyframe time="' +
        end +
        '" value="1"/></interpolable></root>',
    ),
  )
  return { timelineRoot: root, timeScales: tracks }
}

it('uses the last interpolated time scale for the next route step, even while paused', () => {
  const project = createPlayback().current
  const source = input()
  const clock = studioTimelineClock(source, 3)
  expect(clock.frame(project)).toMatchObject({ scale: 0.75, writer: null })
  const sampled = clock.seek(0.73)
  const frame = sampled.frame(project)
  expect(frame.writer).toBe(source.timeScales[0]!.id)
  expect(studioDeltaTime(0.025, frame)).toBe(0.016571659594774246)
  const later = sampled.update(4)
  expect(later.frame(project).scale).toBe(frame.scale)
  expect(studioDeltaTime(0.025, later.seek(0).frame(project))).toBe(0)
  expect(studioDeltaTime(0.025, later.seek(1).frame(project))).toBe(Math.fround(0.025))
  expect(studioDeltaTime(0, frame)).toBe(0)
  expect(() => studioDeltaTime(-1, frame)).toThrow('Negative')
  expect(() => studioDeltaTime(Infinity, frame)).toThrow('timestamp')
})

it('preserves selection diagnostics and refuses a native key collision without changing exact keys', () => {
  const project = createPlayback().current
  const source = input()
  const muted = studioTimelineClock(source, 0, { muted: [source.timeScales[0]!.id] }).seek(1)
  expect(muted.frame(project)).toMatchObject({ scale: 0.75, writer: null })
  expect(muted.tracks[0]?.status).toBe('muted')
  const near = input('1.00000001')
  const track = near.timeScales[0]!
  const prior = {
    ...track.keys[1]!,
    sourceTime: '1',
    time: { numerator: 1n, denominator: 1n },
    id: 'prior',
  }
  const collision = { ...near, timeScales: [{ ...track, keys: [...track.keys, prior] }] }
  const native = studioTimelineClock(collision)
  expect(native.tracks[0]).toMatchObject({
    status: 'invalid',
    reason: expect.stringContaining('Ambiguous'),
  })
  expect(createPlayback(collision).tracks[0]?.status).toBe('active')
})
