import { expect, it } from 'vitest'
import { readTimeline } from '../../src/timeline'
import { createMotion, type MotionTrack } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'
import { rational as r } from '../../src/timeline/time'

function speed(keys: string) {
  const xml =
    '<root><interpolable owner="Timeline" id="objectAnimationSpeed" objectIndex="0">' +
    keys +
    '</interpolable></root>'
  const bound = studioMotion(readTimeline(new TextEncoder().encode(xml)).tracks, {
    sceneId: 'prop',
    objects: [{ key: 22, kind: 1 }],
  })
  expect(bound.issues).toEqual([])
  const track = bound.tracks[0]!
  expect(bound.targets.get(track.id)).toMatchObject({ kind: 'clock', objectKey: 22 })
  return track
}
const key = (t: number, v: number, curve = '') =>
  '<keyframe time="' + t + '" value="' + v + '">' + curve + '</keyframe>'
const point = (t: number, v: number, slope: number | string) =>
  '<curveKeyframe time="' +
  t +
  '" value="' +
  v +
  '" inTangent="' +
  slope +
  '" outTangent="' +
  slope +
  '"/>'

it('integrates from project zero across reversed source keys and held tails', () => {
  const area = speed(key(1, 3) + key(-1, -1)).integral!
  // v(t)=1+2t between the keys.
  expect(area(r(0n))).toEqual(r(0n))
  expect(area(r(1n, 2n))).toEqual(r(3n, 4n))
  expect(area(r(-1n, 2n))).toEqual(r(-1n, 4n))
  expect(area(r(-2n))).toEqual(r(1n))
  expect(area(r(2n))).toEqual(r(5n))
  expect(speed(key(10, 0.2)).integral!(r(30n))).toEqual(r(6n))
})

it('preserves partial Hermite areas, steps and normalized subinterval widths', () => {
  const smooth = speed(key(0, 0, point(0, 0, 0) + point(1, 1, 0)) + key(2, 2))
  expect(smooth.sample(r(1n))).toBe(1)
  expect(smooth.integral!(r(1n))).toEqual(r(3n, 8n))
  expect(smooth.integral!(r(2n))).toEqual(r(2n))
  const curve = point(0, 0, 2) + point(0.5, 1, 2) + point(1, 0, 'INF')
  const step = speed(key(1, 1, curve) + key(3, 3))
  expect(step.integral!(r(2n))).toEqual(r(3n))
  expect(step.integral!(r(3n))).toEqual(r(6n))
  expect(step.integral!(r(4n))).toEqual(r(9n))
  const edge = speed(key(0, 0, point(0.25, 1, 2) + point(0.75, 2, 2)) + key(1, 1))
  expect(edge.integral!(r(1n))).toEqual(r(3n, 2n))
})

it('shares an absolute clock between channels and restores the saved speed on mute', () => {
  const source = speed(key(0, 0) + key(2, 2))
  const clock = { target: source.target, fallback: r(1n, 4n) }
  const sample = (id: string): MotionTrack => ({
    id,
    owner: 'Animator',
    group: 'item',
    target: id,
    priority: 0,
    stage: 'motion',
    clock,
    sample: (time) => Number(time.numerator) / Number(time.denominator),
  })
  const input = { tracks: [source, sample('x'), sample('y')] }
  const player = createPlayback()
  const motion = createMotion(input)
  const muted = createMotion(input, { muted: [source.id] })
  for (const time of [2n, 0n, 1n, 2n]) {
    const frame = player.seek(r(time))
    const result = motion.sample(frame)
    expect(result.value('x')).toBe(Number(time * time) / 2)
    expect(result.writer('y')!.time).toEqual(result.writer('x')!.time)
    expect(result.value(source.target)).toBe(Number(time))
    expect(muted.sample(frame).value('x')).toBe(Number(time) / 4)
  }
  expect(() => createMotion({ tracks: [{ ...source, weight: 0.5 }] })).toThrow('absolute speed')
})
