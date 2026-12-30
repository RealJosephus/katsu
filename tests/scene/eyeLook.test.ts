import { expect, it } from 'vitest'
import type { EyeMotion } from '../../src/assets/makerGaze'
import type { Quaternion, Vector } from '../../src/assets/transforms'
import { aimEyes, eyeTargets, neutralEyes, type EyeFrame } from '../../src/scene/eyeLook'

const identity: Quaternion = [0, 0, 0, 1]
const reference = { original: identity, parent: identity }
const rig = {
  forward: [0, 0, 1],
  up: [0, 1, 0],
  correct: true,
  spacing: 0.125,
  away: 0.5,
  references: [reference, reference],
} as const
const state: EyeMotion = {
  limits: { minimum: -30, maximum: 20, up: -35, down: 15 },
  lookType: 1,
  threshold: 0,
  multiplier: 1,
  maxDifference: 180,
  speed: 5,
  frontDistance: 8,
  nearDistance: 2,
  horizontalLimit: 100,
  verticalLimit: 95,
}
const eye = { position: [0, 0, 0], parent: identity } as const
const frame: EyeFrame = {
  root: { position: [0, 0, 0], rotation: identity },
  center: {
    world: Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
    rotation: identity,
  },
  eyes: [eye, eye],
}
const single = { ...rig, correct: false }
const neutral = neutralEyes(rig)
function turn(target: Vector, settings = state, dt = 0.2, previous = neutral) {
  return aimEyes(single, settings, frame, eyeTargets(single, settings, frame, target), previous, dt)
}

it('keeps separation in the scaled center frame, even when the target is too close', () => {
  const world = Float64Array.of(2, 0, 0, 0, 0.2, 1, 0, 0, 0, 0, 3, 0, 1, 2, 3, 1)
  const pose = { ...frame, center: { world, rotation: identity } }
  const goal = eyeTargets(rig, state, pose, [1, 2, 3.25])
  expect(goal.position).toEqual([1, 2, 3.25])
  expect(goal.targets).toEqual([
    [0.75, 2, 4.5],
    [1.25, 2, 4.5],
  ])
  const azimuth = eyeTargets(rig, state, frame, [3, 2, 4])
  expect(azimuth.targets[0][0]).toBeCloseTo(2.9, 5)
  expect(azimuth.targets[0][2]).toBeCloseTo(4.075, 5)
  expect(azimuth.targets[1][1]).toBe(2)
  expect(() =>
    eyeTargets(
      rig,
      state,
      { ...frame, center: { world: new Float64Array(16), rotation: identity } },
      [0, 0, 1],
    ),
  ).toThrow(/Singular/)
})

it('clamps each side separately and advances a fraction of the difference from the last frame', () => {
  const a = turn([1, 0, 1], state, 0.1)
  expect(a.eyes.map((x) => x.horizontal)).toEqual([10, 15])
  const b = turn([1, 0, 1], state, 0.1, a.eyes)
  expect(b.eyes.map((x) => x.horizontal)).toEqual([15, 22.5])
  expect(a.eyes[0].rotation[1]).toBeCloseTo(Math.sin(Math.PI / 36), 6)
  expect(turn([-1, 0, 1]).eyes.map((x) => x.horizontal)).toEqual([-30, -20])
  expect(turn([1, 0, 1], state, 0, a.eyes)).toEqual(a)
  expect(turn([0, 1, 1]).eyes[0].vertical).toBe(-35)
  expect(turn([0, -1, 1]).eyes[1].vertical).toBe(15)
  expect(neutralEyes(rig)).toEqual(neutral)
})

it('uses the dead zone, signed bend and residual limit before clamping', () => {
  const settings = { ...state, threshold: 50, multiplier: -0.25 }
  expect(Math.abs(turn([1, 0, 1], settings).eyes[0].horizontal)).toBe(0)
  expect(turn([1, 0, 1], { ...settings, threshold: 5 }).eyes[0].horizontal).toBeCloseTo(-10, 4)
  expect(turn([1, 0, 1], { ...settings, maxDifference: 30 }).eyes[0].horizontal).toBeCloseTo(-15, 4)
})

it('chooses a shared look-away heading from previous left yaw and inverts vertical aim', () => {
  const away = { ...state, lookType: 2 }
  const goal = eyeTargets(rig, away, frame, [0, 0, 0.25])
  expect(goal.targets).toEqual([
    [0, 0, 2],
    [0, 0, 2],
  ])
  expect(goal.away).toBe(true)
  const a = turn([0, 0, 1], away)
  expect(a.eyes[0].horizontal).toBeCloseTo(12.5, 5)
  expect(a.eyes[1].horizontal).toEqual(a.eyes[0].horizontal)
  const b = turn([0, 1, 1], away, 0.2, turn([-1, 0, 1]).eyes)
  expect(b.eyes.map((x) => x.horizontal)).toEqual([-30, -20])
  expect(b.eyes[0].vertical).toBe(35)
  const outside = eyeTargets(rig, away, frame, [0, 0, -1])
  expect(outside).toMatchObject({ away: false, outside: true })
  expect(outside.position[1]).toBeCloseTo(-8 * Math.sin(Math.PI / 36), 6)
  expect(outside.targets[0][0]).toBeLessThan(outside.targets[1][0])
})

it('retains the roll history and neutral rotation on a nontrivial parent frame', () => {
  const at = turn([1, 1, 1], state, 0.1)
  const returning = turn([0, 0, 1], state, 0.1, at.eyes)
  expect(Math.abs(returning.eyes[0].rotation[2])).toBeGreaterThan(0.001)
  const q: Quaternion = [0, 0, Math.SQRT1_2, Math.SQRT1_2]
  const rotated = { ...single, references: [{ parent: q, original: q }, reference] as const }
  const posed = { ...frame, eyes: [{ ...eye, parent: q }, eye] as const }
  const result = aimEyes(
    rotated,
    state,
    posed,
    eyeTargets(rotated, state, posed, [0, 0, 1]),
    neutralEyes(rotated),
    0.1,
  )
  expect(result.eyes[0].rotation[2]).toBeCloseTo(Math.SQRT1_2, 6)
  expect(() => turn([0, 0, 1], state, -1)).toThrow(/interval/)
  expect(() => turn([NaN, 0, 1])).toThrow(/target/)
  expect(() => turn([0, 0, 1], { ...state, lookType: 4 })).toThrow(/mode/)
})
