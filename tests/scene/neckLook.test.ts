import { expect, it } from 'vitest'
import type { Quaternion, Vector } from '../../src/assets/transforms'
import { blendTurn, createNeckLook, turnBetween, type NeckFrame } from '../../src/scene/neckLook'
import { axisAngle, forward, rotate, up } from '../../src/scene/lookMath'

const identity: Quaternion = [0, 0, 0, 1]
const rest = [identity, identity] as const
const axes = { position: [0, 0, 0], rotation: identity } as const
const frame: NeckFrame = {
  base: axes,
  aim: axes,
  head: identity,
  parent: identity,
  headReference: identity,
}
const limits = { minimum: -25, maximum: 25, up: -10, down: 15 }
const state = {
  neck: limits,
  head: { ...limits, maximum: 20 },
  horizontalLimit: 70,
  verticalLimit: 80,
  margin: 10,
  away: 5,
  speed: 2,
  lookType: 1,
}
const curve = [0, 1].map((time) => ({ time, value: time, inTangent: 1, outTangent: 1 }))
const rig = {
  curve,
  duration: 1,
  blend: 1,
  states: [state, { ...state, lookType: 0 }, { ...state, lookType: 2 }, state],
}
function actor() {
  const solve = createNeckLook(rig)
  return (position: Vector, pattern = 0, dt = 0.5, pose = frame) =>
    solve(pattern, position, dt, rest, () => pose)
}
const direction = (angle: number) => rotate(axisAngle(up, angle), forward)

it('changes interpolation at the native dot threshold and chooses the short arc', () => {
  for (const w of [0.94, 0.94999, 0.95, 0.95001, 0.99]) {
    const y = Math.sqrt(1 - w * w)
    const expected = w >= 0.95 ? y / Math.hypot(y, 3 + w) : Math.sin(Math.acos(w) / 4)
    for (const sign of [-1, 1]) {
      expect(blendTurn(identity, [0, y * sign, 0, w * sign], 0.25)[1]).toBeCloseTo(expected, 6)
    }
  }
  expect(blendTurn(identity, [0, 0, 0, -1], 0.5)).toEqual(identity)
})

it('preserves the facing at tiny distances and chooses a stable half turn behind', () => {
  for (const v of [
    [0, 0, 0],
    [0, 9e-6, 0],
    [0, 0.0014, 1],
  ] as const)
    expect(turnBetween(forward, v)).toEqual(identity)
  expect(turnBetween(forward, [0, 1e-5, 0])[0]).toBeCloseTo(-Math.SQRT1_2, 6)
  expect(turnBetween(forward, [0, 0.0015, 1])[0]).toBeCloseTo(-0.00075, 7)
  expect(turnBetween(forward, [0, 0, -1])[0]).toBeCloseTo(1, 6)
})

it('gives the head first claim on both axes before smoothing and blending', () => {
  const step = actor()
  const a = step([1, 0, 1], 0, 0.25)
  expect(a.angles[1].yaw).toBe(10)
  expect(a.angles[0].yaw).toBeCloseTo(12.5, 4)
  expect(a.rotations[1][1]).toBeCloseTo(Math.sin(Math.PI / 144), 4)
  const b = step([0, 1, 1], 0, 1)
  expect(b.angles.map((x) => x.pitch)).toEqual([-10, -10])
  expect(b.angles.map((x) => x.yaw)).toEqual([0, 0])
  expect(step([0, -1, 1], 0, 1).angles.map((x) => x.pitch)).toEqual([15, 15])
})

it('retains the break state per pattern until reentry, without resetting same-type blends', () => {
  const a = actor(),
    b = actor()
  expect(a(direction(75), 0, 0.1).outside).toBe(false)
  expect(a(direction(82), 0, 0.1).outside).toBe(true)
  expect(a(direction(75), 3, 0.1)).toMatchObject({ outside: false, elapsed: Math.fround(0.3) })
  expect(a(direction(75)).outside).toBe(true)
  expect(b(direction(75)).outside).toBe(false)
  expect(a(direction(68)).outside).toBe(false)
  expect(a(direction(75)).outside).toBe(false)
})

it('keeps animated locals separate from fixed targets and starts changes at the unblended turn', () => {
  const solve = createNeckLook(rig)
  const base = [axisAngle(up, 4), axisAngle(up, 8)] as const
  const now = solve(1, direction(30), 0.1, base, () => frame)
  expect(now.rotations).toEqual(base)
  expect(now.angles[1].yaw).toBe(20)
  const first = solve(0, direction(45), 0.25, rest, (input) => {
    expect(input).toEqual(base)
    return frame
  })
  expect(first.elapsed).toBe(0.25)
  expect(first.rotations[1]).toEqual(blendTurn(base[1], axisAngle(up, 20), 0.25))
  const paused = solve(0, forward, 0, rest, () => frame)
  expect(paused.elapsed).toBe(0.25)
  expect(paused.angles).toEqual(first.angles)
  expect(paused.rotations[1][1]).toBeCloseTo(Math.sin(Math.PI / 18), 6)
  const back = solve(1, forward, 0.25, base, (input) => {
    expect(input).toBe(base)
    return frame
  })
  expect(back.rotations[1]).toEqual(blendTurn(paused.rotations[1], base[1], 0.25))
})

it('uses accumulated yaw for avoidance, and retains both angles only inside the lower rear wedge', () => {
  const a = actor(),
    b = actor()
  a(direction(35))
  b(direction(-35))
  expect(a([0, 1, 1], 2).goal).toMatchObject({ yaw: 45, pitch: expect.closeTo(45, 4) })
  expect(b(forward, 2).goal.yaw).toBe(-50)
  const pose: NeckFrame = { ...frame, aim: { position: [1, 1, 4], rotation: identity } }
  const current = a(direction(35))
  for (const p of [
    [1, 1, 4],
    [0.75, 0.9, 3.8],
  ] as const) {
    const at = a(p, 0, 0.2, pose)
    expect(at.hold).toBe(true)
    expect(at.angles).toEqual(current.angles)
  }
  for (const p of [
    [1.1, 0.9, 3.8],
    [0.75, 1, 3.8],
    [0, 0.9, 3.8],
  ] as const)
    expect(a(p, 0, 0.2, pose).hold).toBe(false)
  expect(() => a(forward, 4)).toThrow(/mode/)
  expect(() => a(forward, 1, -1)).toThrow(/input/)
  expect(() => a([0, Infinity, 0])).toThrow(/input/)
})
