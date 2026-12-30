import { expect, test } from 'vitest'
import { createInstances } from '../../src/scene/instances'
import { readPmxScene } from '../../src/scene/pmx'
import { readVrmScene } from '../../src/scene/vrm'
import { createMotion, type MotionTrack } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { rational } from '../../src/timeline/time'
import { fin } from '../formats/pmx/fin'
import { kite } from '../formats/vrm/kite'

const file = fin().bytes
const scene = readPmxScene(file)
const origin = { token: 'Fin', size: file.length, version: '1' }
const zero = rational(0n)
const one = rational(1n)
function track(target: string, sample: MotionTrack['sample']): MotionTrack {
  return {
    id: target,
    owner: 'clip',
    target,
    group: 'body',
    stage: 'target',
    priority: 0,
    sample,
    clip: { start: zero, end: rational(2n) },
  }
}

test('samples across layouts, drops late readbacks and restores the authored pose outside the clip', () => {
  const store = createInstances()
  const a = store.add('a', origin, scene)
  const b = store.add('b', origin, scene)
  const pose = store.pose(a)
  pose.weight(0, 0, -0.5)
  pose.rotate(1n, [0, 0, 90])
  const before = pose.revision
  store.place(a, Float32Array.of(1, 0, 0, 0, 0, 2, 0, 0, 0, 0, -1, 0, 9, 8, 7, 1))
  const left = { instance: a, part: 0 },
    right = { instance: b, part: 0 }
  const both = store.layout([left, right])
  const solo = store.layout([right])
  const reversed = store.layout([right, left])
  const initial = both.sample()
  const player = createPlayback()
  let reads = 0
  const motion = createMotion({
    tracks: [
      track('origin', () => [3, 4, 5]),
      track('translation', () => [1, 2, 3]),
      track('rotation', () => [0, 0, 0, 1]),
      track('offset', () => [0, 0, 1, 0]),
      track('amount', (time) => {
        reads++
        return Number(time.numerator) + 1
      }),
    ],
  })
  store.setAnimation({
    current: () => player.current,
    motion,
    bindings: [
      {
        instance: a,
        routes: [
          { kind: 'placement', target: 'origin' },
          { kind: 'position', node: 1n, target: 'translation' },
          { kind: 'rotation', node: 1n, target: 'rotation' },
          { kind: 'rotationOffset', node: 0n, target: 'offset' },
          { kind: 'weight', part: 0, channel: 0, target: 'amount' },
        ],
      },
    ],
  })
  expect(() => initial.resolve(0)).toThrow('Stale animation')
  const first = both.sample()
  const animated = first.frames[0]!
  expect(first.motion?.frame).toBe(player.current)
  expect(first.motion?.writer('origin')?.owner).toBe('clip')
  expect(animated.world.subarray(0, 4)).toEqual(Float32Array.of(-1, 0, 0, 0))
  expect([...animated.world.subarray(12, 16)]).toEqual([1, 2, 3, 1])
  expect([...animated.world.subarray(28)]).toEqual([1, 2, 3, 1])
  expect(animated.placement).toEqual(
    Float32Array.of(1, 0, 0, 0, 0, 2, 0, 0, 0, 0, -1, 0, 3, 4, 5, 1),
  )
  expect(animated.delta?.[7]).toBe(0.25)
  expect(reversed.sample().frames[1]).toBe(animated)
  expect(first.frames[1]).toBe(initial.frames[1])
  expect(reads).toBe(1)
  player.seek(one)
  expect(() => first.resolve(4)).toThrow('Stale animation')
  expect(reads).toBe(1)
  expect(solo.sample().frames[0]).toBe(initial.frames[1])
  const second = both.sample()
  expect(second.frames[0]!.delta?.[7]).toBe(0.5)
  expect(reads).toBe(2)
  expect(pose.revision).toBe(before)
  expect(pose.getWeight(0, 0)).toBe(-0.5)
  expect(pose.getRotation(1n)).toEqual([0, 0, 90])
  player.revise({})
  expect(() => second.resolve(1)).toThrow('Stale animation')
  const refreshed = both.sample()
  expect(refreshed.frames[0]!.revision).toBeGreaterThan(second.frames[0]!.revision)
  expect(reads).toBe(3)
  player.seek(rational(2n))
  const out = both.sample()
  expect(out.frames[0]!.world).toBe(initial.frames[0]!.world)
  expect(out.frames[0]!.delta).toBe(initial.frames[0]!.delta)
  expect(out.frames[0]!.placement).toEqual(initial.frames[0]!.placement)
  player.seek(zero)
  both.sample()
  store.setAnimation()
  expect(both.sample().frames[0]!.delta?.[7]).toBe(-0.125)
  expect(reads).toBe(4)
})

test('applies node morphs to every primitive and atomically rejects conflicting bindings', () => {
  const store = createInstances()
  const bytes = kite(false).bytes()
  const avatar = readVrmScene(bytes)
  const a = store.add('actor', { token: 'Kite', size: bytes.length, version: '1' }, avatar)
  const layout = store.layout([
    { instance: a, part: 0 },
    { instance: a, part: 1 },
  ])
  const player = createPlayback()
  const motion = createMotion({ tracks: [track('lift', () => -0.5)] })
  const route = { kind: 'weight', target: 'lift', part: 0, channel: 0 } as const
  const program = { current: () => player.current, motion }
  const input = { ...program, bindings: [{ instance: a, routes: [route] }] }
  store.setAnimation(input)
  const first = layout.sample()
  const ref = createInstances()
  const other = ref.add('ref', a.origin, avatar)
  ref.pose(other).weight(0, 0, -0.5)
  const expected = ref.pose(other).frames()
  for (const [i, frame] of first.frames.entries()) {
    expect(frame.delta).toEqual(expected[i]!.delta)
    expect(frame.normalDelta).toEqual(expected[i]!.normalDelta)
  }
  expect(() =>
    store.setAnimation({
      ...program,
      bindings: [{ instance: a, routes: [route, { ...route, part: 1 }] }],
    }),
  ).toThrow('Duplicate animation destination')
  expect(() =>
    store.setAnimation({
      ...program,
      bindings: [{ instance: a, routes: [{ kind: 'rotation', node: 777n, target: 'lift' }] }],
    }),
  ).toThrow('Unknown animated Transform')
  expect(first.resolve(1)?.instance).toBe(a)
  const b = store.replace(a, origin, scene)
  expect(() => store.setAnimation(input)).toThrow('Stale geometry')
  const next = store.layout([{ instance: b, part: 0 }])
  expect(next.sample().frames[0]!.delta).toBeUndefined()
  store.setAnimation({ ...program, bindings: [{ instance: b, routes: [route] }] })
  expect(next.sample().frames[0]!.delta?.[7]).toBe(-0.125)
  expect(store.pose(b).revision).toBe(0)
})

test('keeps animated signed scale separate from manual offsets and validates the destination type', () => {
  const store = createInstances()
  const a = store.add('a', origin, scene)
  const layout = store.layout([{ instance: a, part: 0 }])
  const player = createPlayback()
  const current = () => player.current
  const motion = createMotion({ tracks: [track('size', () => [-0.5, 2, 1])] })
  store.setAnimation({
    current,
    motion,
    bindings: [{ instance: a, routes: [{ kind: 'scale', target: 'size', node: 1n }] }],
  })
  expect(layout.sample().frames[0]!.world[0]).toBe(-0.5)
  store.pose(a).rotate(1n, [0, 0, 90])
  expect(layout.sample().frames[0]!.world[1]).toBe(-0.5)
  store.setAnimation({
    current,
    motion,
    bindings: [{ instance: a, routes: [{ kind: 'rotation', target: 'size', node: 1n }] }],
  })
  expect(() => layout.sample()).toThrow('Invalid rotation value')
  store.setAnimation()
  expect(layout.sample().frames[0]!.world[1]).toBe(1)
})
