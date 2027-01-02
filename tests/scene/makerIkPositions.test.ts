import { expect, it } from 'vitest'
import type { Vector } from '../../src/assets/transforms'
import { ikLookRotation } from '../../src/scene/ikRotation'
import { forward, magnitude, rotate, subtract, up } from '../../src/scene/lookMath'
import {
  solveMakerIkPositions,
  type MakerIkGoal,
  type MakerIkPositions,
} from '../../src/scene/makerIkPositions'

const settings = {
  iterations: 4,
  links: [
    { a: 0, b: 3, push: 0.5, pull: 1 },
    { a: 1, b: 2, push: 0.5, pull: 1 },
    { a: 0, b: 1, push: 0, pull: 0 },
    { a: 2, b: 3, push: 0, pull: 0 },
  ],
}
function goal(x: number, y: number): MakerIkGoal {
  return {
    upper: [x, y, 0],
    middle: [x, 2 * y, 0],
    end: [x, 2 * y, 1],
    target: [x, 2 * y, 1],
    pole: [x, 2 * y, 0],
  }
}
function pose() {
  return { root: [0, 0, 0] as Vector, limbs: [goal(-2, 1), goal(2, 1), goal(-2, -1), goal(2, -1)] }
}

function near(a: Vector, b: Vector) {
  for (const [i, n] of a.entries()) expect(Math.abs(n - b[i]!)).toBeLessThan(1e-6)
}

it('constructs the bend plane and falls back to the shortest turn for nearly parallel axes', () => {
  for (const z of [
    [1, 0, 0],
    [0, 0, -1],
    [0, 0, 1],
    [0, -1, 0],
  ] as const) {
    near(rotate(ikLookRotation(z, z), forward), z)
  }
  const q = ikLookRotation([0, -3, 0], [0.000001, -1, 0])
  near(rotate(q, up), [0, 0, 1])
  near(rotate(ikLookRotation([0, -3, 0], [0.0001, -1, 0]), up), [1, 0, 0])
})

it('preserves both lengths and uses the requested pole only after all shared-root iterations', () => {
  const input = pose()
  const original = structuredClone(input)
  const rounds: MakerIkPositions[] = []
  const result = solveMakerIkPositions(settings, input, (v) => rounds.push(v))
  expect(input).toEqual(original)
  expect(rounds).toHaveLength(4)
  near(result.root, input.root)
  for (const [i, limb] of result.limbs.entries()) {
    near(limb.upper, input.limbs[i]!.upper)
    near(limb.middle, input.limbs[i]!.middle)
    near(limb.end, input.limbs[i]!.target)
  }
  const changed = pose()
  changed.limbs[0] = { ...changed.limbs[0]!, pole: [-2, 1, 1] }
  const second: MakerIkPositions[] = []
  const flipped = solveMakerIkPositions(settings, changed, (v) => second.push(v))
  expect(rounds).toEqual(second)
  near(flipped.limbs[0]!.middle, [-2, 1, 1])
  near(flipped.limbs[0]!.end, [-2, 2, 1])
  expect(flipped.limbs.slice(1)).toEqual(result.limbs.slice(1))
})

it('shares a displaced hand with the other chains, pins the final goal and remeasures after resizing', () => {
  const input = pose()
  input.limbs[0] = { ...input.limbs[0]!, target: [-4, 5, 1] }
  const frames: MakerIkPositions[] = []
  const solved = solveMakerIkPositions(settings, input, (v) => frames.push(v))
  expect(solved.root[0]).toBeLessThan(0)
  expect(solved.root[1]).toBeGreaterThan(0)
  expect(solved.limbs[2]!.upper).not.toEqual(input.limbs[2]!.upper)
  expect(solved.limbs[0]!.end).toEqual(input.limbs[0]!.target)
  expect(frames[0]!.root).not.toEqual(frames[3]!.root)
  for (const frame of frames)
    for (const l of frame.limbs) {
      expect(magnitude(subtract(l.upper, frame.root))).toBeCloseTo(Math.sqrt(5), 5)
      expect(magnitude(subtract(l.middle, l.upper))).toBeCloseTo(1, 5)
      expect(magnitude(subtract(l.end, l.middle))).toBeCloseTo(1, 5)
    }
  const first = solveMakerIkPositions({ ...settings, iterations: 1 }, input)
  expect(first.root).not.toEqual(solved.root)
  input.limbs[0] = { ...input.limbs[0]!, middle: [-2, 3, 0] }
  const resized = solveMakerIkPositions(settings, input).limbs[0]!
  expect(magnitude(subtract(resized.middle, resized.upper))).toBeCloseTo(2, 5)
})

it('applies body pull without stretching the unshifted segments', () => {
  const input = pose()
  const rounds: MakerIkPositions[] = []
  const original = solveMakerIkPositions(settings, input)
  const moved = solveMakerIkPositions(settings, { ...input, bodyOffset: [0, 0.5, 0] }, (r) =>
    rounds.push(r),
  )
  expect(moved.root).not.toEqual(original.root)
  for (const state of rounds)
    for (const l of state.limbs) {
      expect(magnitude(subtract(l.upper, state.root))).toBeCloseTo(Math.sqrt(5), 5)
      expect(magnitude(subtract(l.middle, l.upper))).toBeCloseTo(1, 5)
    }
  expect(() => solveMakerIkPositions(settings, { ...input, bodyOffset: [0, NaN, 0] })).toThrow(
    'offset',
  )
})

it('rejects invalid chain counts, weights, degenerate lengths and unbounded iteration requests', () => {
  const input = pose()
  expect(() => solveMakerIkPositions({ ...settings, iterations: Infinity }, input)).toThrow(
    'system',
  )
  expect(() =>
    solveMakerIkPositions({ ...settings, links: settings.links.slice(1) }, input),
  ).toThrow('system')
  expect(() =>
    solveMakerIkPositions(
      { ...settings, links: settings.links.map((l) => ({ ...l, push: NaN })) },
      input,
    ),
  ).toThrow('link')
  input.limbs[0] = { ...input.limbs[0]!, middle: input.limbs[0]!.upper }
  expect(() => solveMakerIkPositions(settings, input)).toThrow('segment')
})
