import { expect, test } from 'vitest'
import { createMotion, type MotionTrack } from '../../src/timeline/motion'
import { propertySampler, type Property } from '../../src/timeline/property'
import { createPlayback } from '../../src/timeline/playback'
import { frameTime, rational } from '../../src/timeline/time'

const t = (frame: number) => frameTime(BigInt(frame), 30)
const key = (frame: number, value: Property) => ({ id: 'key/' + frame, time: t(frame), value })
function track(
  id: string,
  target: string,
  value: Property,
  options: Partial<MotionTrack> = {},
): MotionTrack {
  return {
    id,
    target,
    owner: 'actor',
    priority: 0,
    stage: 'motion',
    group: target,
    sample: () => value,
    ...options,
  }
}
const link = (source: string, target: string, priority = 0) => ({
  id: source + '-' + target,
  owner: 'link',
  source,
  target,
  priority,
})

test('a face clip replaces only its declared channels over a half-open interval', () => {
  const clip = { start: t(10), end: t(20), mask: ['blink'] }
  const player = createPlayback()
  const motion = createMotion({
    tracks: [
      track('body', 'x', 0, { sample: propertySampler([key(0, 0), key(30, 30)]) }),
      track('foot', 'ik', true, { mode: 'step' }),
      track('expression', 'blink', 0, { sample: propertySampler([key(0, 0), key(30, 1)]) }),
      track('face', 'blink', 0.8, { clip }),
      track('default', 'ik', false, { clip, mode: 'step' }),
    ],
  })
  expect(motion.tracks.at(-1)?.status).toBe('masked')
  for (const i of [9, 10, 19, 20, 19, 10, 9]) {
    const result = motion.sample(player.seekFrame(BigInt(i), 30))
    const inside = i >= 10 && i < 20
    expect(result.value('x')).toBeCloseTo(i, 12)
    expect(result.value('ik')).toBe(true)
    expect(result.value('blink')).toBeCloseTo(inside ? 0.8 : i / 30, 12)
    expect(result.writer('blink')?.id).toBe(inside ? 'face' : 'expression')
    expect(result.contributions('blink').map((c) => c.id)).toEqual(
      inside ? ['expression', 'face'] : ['expression'],
    )
  }
})

test('clips use exact local time, signed speeds, loops, fades, ordered addition and step cuts', () => {
  const player = createPlayback()
  const clip = {
    start: t(1),
    end: t(11),
    offset: t(3),
    speed: rational(-2n),
    loop: { start: t(0), end: t(4) },
    fadeIn: t(2),
    fadeOut: t(4),
  }
  const sample = propertySampler([key(4, 4), key(0, 0)])
  const motion = createMotion({
    base: new Map([['x', 10]]),
    tracks: [
      track('add', 'x', -2, { priority: 1, mode: 'add', weight: 0.25 }),
      track('back', 'x', 0, { sample, clip }),
      track('switch', 'ik', false, { clip, mode: 'step' }),
    ],
  })
  const check = (i: number) => motion.sample(player.seek(t(i)))
  expect(check(1).value('x')).toBe(9.5)
  expect(check(1).value('ik')).toBe(false)
  expect(check(2).value('x')).toBe(5)
  expect(check(2).contributions('x')[0]).toMatchObject({ time: t(1), weight: 0.5, value: 5.5 })
  expect(check(3).value('x')).toBe(2.5)
  expect(check(10).value('x')).toBe(7.25)
  expect(check(11).value('ik')).toBeUndefined()
  expect(check(11).value('x')).toBe(9.5)
})

test('solve targets before direct overrides, preserve independent links and isolate the closing edge', () => {
  const player = createPlayback()
  const input = {
    tracks: [
      track('start', 'a', 2, { stage: 'target' }),
      track('gate', 'switch', false, {
        mode: 'step',
        sample: propertySampler([key(0, true), key(2, false)]),
      }),
      track('last', 'b', 18, { stage: 'override' }),
      track('other', 'p', 12),
      track('rest', 'b', 4),
    ],
    constraints: [
      { ...link('b', 'c', 3), transform: (v: Property) => Number(v) + 5 },
      { ...link('c', 'a', 0), gate: 'switch' },
      { ...link('a', 'b', 2), weight: 0.5 },
      link('p', 'q'),
      link('q', 'q'),
    ],
  }
  const motion = createMotion(input)
  const frame = motion.sample(player.current)
  expect(frame.issues).toContainEqual({
    id: 'c-a',
    target: 'a',
    reason: 'cycle',
    path: ['c', 'a', 'b', 'c'],
  })
  expect(frame.issues).toContainEqual({ id: 'q-q', target: 'q', reason: 'cycle', path: ['q', 'q'] })
  expect(frame.value('q')).toBe(12)
  expect(frame.value('c')).toBe(8)
  expect(frame.value('b')).toBe(18)
  expect(frame.writer('b')).toMatchObject({ id: 'last', stage: 'override', owner: 'actor' })
  expect(frame.contributions('b').map((c) => [c.stage, c.value])).toEqual([
    ['motion', 4],
    ['constraint', 3],
    ['override', 18],
  ])
  expect(motion.sample(player.seek(t(2))).issues).toHaveLength(1)
  expect(motion.sample(player.seek(t(0))).issues).toEqual(frame.issues)
})

test('writes to one destination are ordered by priority then declaration, never readiness', () => {
  const motion = createMotion({
    tracks: [track('first', 'x', 1), track('second', 'y', 2)],
    constraints: [
      link('x', 'child', 2),
      link('y', 'child', 2),
      link('x', 'later'),
      link('later', 'child', 1),
      link('child', 'leaf'),
    ],
  })
  const result = motion.sample(createPlayback().current)
  expect(result.contributions('child').map((c) => c.id)).toEqual([
    'later-child',
    'x-child',
    'y-child',
  ])
  expect(result.value('leaf')).toBe(2)
})

test('missing inputs stay inspectable and source switches and mix groups are independent', () => {
  const player = createPlayback()
  const input = {
    tracks: [
      track('missing', 'x', 0, { sample: () => undefined }),
      track('base', 'y', 4),
      track('off', 'y', 10, { enabled: false }),
      track('add', 'z', 1, { mode: 'add' }),
      track('solo', 'x', 3),
    ],
    constraints: [link('none', 'destination'), { ...link('x', 'gated'), gate: 'unknown' }],
  }
  const result = createMotion(input, { muted: ['solo'] }).sample(player.current)
  expect(result.issues.map((i) => i.reason)).toEqual([
    'missing-motion',
    'missing-base',
    'missing-switch',
    'missing-input',
  ])
  expect(result.value('y')).toBe(4)
  const solo = createMotion(input, { solo: ['solo', 'off'] }).sample(player.current)
  expect(solo.value('x')).toBe(3)
  expect(solo.writer('y')).toBeUndefined()
})

test('each frame is evaluated once across reads, pauses and duplicate timestamps', () => {
  let count = 0
  const motion = createMotion({ tracks: [track('curve', 'x', 0, { sample: () => ++count })] })
  const player = createPlayback()
  const initial = motion.sample(player.current)
  expect(motion.sample(player.seek(t(0)))).toBe(initial)
  player.play(t(0))
  const next = motion.sample(player.tick(t(1)))
  expect(motion.sample(player.tick(t(1)))).toBe(next)
  player.pause()
  expect(motion.sample(player.tick(t(12)))).toBe(next)
  expect(count).toBe(2)
  expect(motion.sample(player.revise({})).value('x')).toBe(3)
})

test('quaternion interpolation takes the short arc and retains extrapolation', () => {
  const a = key(0, [0, 0, 0, 1])
  const b = key(2, [0, 0, -1, -1])
  const q = propertySampler([a, b])(t(1))
  expect(q).toEqual([
    0,
    0,
    expect.closeTo(Math.sin(Math.PI / 8), 12),
    expect.closeTo(Math.cos(Math.PI / 8), 12),
  ])
  expect(propertySampler([a, key(2, [0, 0, 0, -1])])(t(1))).toEqual(a.value)
  const curve = [
    { time: 0, value: 0, inTangent: 0, outTangent: 8 },
    { time: 1, value: 1, inTangent: 0, outTangent: 0 },
  ]
  const at = propertySampler([{ ...a, curve }, b])(t(1))
  expect(at).toEqual([
    0,
    0,
    expect.closeTo(Math.sin((3 * Math.PI) / 8), 12),
    expect.closeTo(Math.cos((3 * Math.PI) / 8), 12),
  ])
  const spin = createMotion({
    base: new Map([['turn', q]]),
    tracks: [track('p', 'turn', q, { mode: 'add' })],
  })
  expect(spin.sample(createPlayback().current).value('turn')).toEqual([
    0,
    0,
    expect.closeTo(Math.SQRT1_2, 12),
    expect.closeTo(Math.SQRT1_2, 12),
  ])
})

test('invalid intervals, writers, keys and blends cannot publish an inconsistent frame', () => {
  const writer = track('one', 'x', 1)
  expect(() => createMotion({ tracks: [writer, writer] })).toThrow('duplicate')
  expect(() => createMotion({ tracks: [{ ...writer, clip: { start: t(2), end: t(2) } }] })).toThrow(
    'interval',
  )
  expect(() => createMotion({ tracks: [{ ...writer, weight: NaN }] })).toThrow('weight')
  expect(() => propertySampler([key(0, [0, 0, 0, 0])])).toThrow('quaternion')
  expect(() => propertySampler([key(0, 2), key(0, 3)])).toThrow('Ambiguous')
  expect(() => propertySampler([key(0, 2), key(1, true)])).toThrow('Inconsistent')
  const broken = createMotion({ tracks: [writer, track('two', 'x', [1, 2, 3])] })
  expect(() => broken.sample(createPlayback().current)).toThrow('Incompatible')
})
