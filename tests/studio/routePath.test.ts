import { expect, it } from 'vitest'
import type { Vector } from '../../src/assets/transforms'
import { studioRouteEase } from '../../src/timeline/studioRouteEase'
import { studioRoutePath, studioRouteSegments } from '../../src/timeline/studioRoutePath'
import type { StudioRouteGuide } from '../../src/timeline/studioRoute'

function guide(index: number, curve: boolean, linked: boolean): StudioRouteGuide {
  const point = {
    id: 'p' + index,
    parent: 'root',
    position: [index, 0, 0],
    rotation: [0, 0, 0, 1],
    scale: [1, 1, 1],
  } as const
  return {
    source: null,
    point,
    aid: { ...point, id: 'a' + index, parent: point.id, position: [0, 1, 0] },
    connection: Number(curve),
    linked,
    initialized: true,
    speed: index + 1,
    easeType: 21 + index,
  }
}

it('groups linked curves without consuming a terminal aid or merging across the loop seam', () => {
  const points = [
    guide(0, true, true),
    guide(1, true, true),
    guide(2, false, false),
    guide(3, true, true),
  ]
  for (const loop of [false, true]) {
    const segments = studioRouteSegments(points, loop)
    expect(
      segments.map((s) => [s.first, s.next, s.speed, s.easeType, s.knots.map((m) => m.id)]),
    ).toEqual([
      [0, 2, 1, 21, ['p0', 'a0', 'p1', 'a1', 'p2']],
      [2, 3, 3, 23, ['p2', 'p3']],
      ...(loop ? [[3, 0, 4, 24, ['p3', 'a3', 'p0']]] : []),
    ])
  }
  expect(studioRouteSegments(points.slice(0, 2), false)[0]!.knots.map((m) => m.id)).toEqual([
    'p0',
    'a0',
    'p1',
  ])
  expect(studioRouteSegments(points.slice(0, 2), true)[0]!.knots.map((m) => m.id)).toEqual([
    'p0',
    'a0',
    'p1',
    'a1',
    'p0',
  ])
  expect(studioRouteSegments(points.slice(0, 1), true)).toEqual([])
})

it('measures the expanded spline while evaluating only the original interval', () => {
  const line = studioRoutePath(
    [
      [0, 0, 0],
      [3, 0, 0],
    ],
    9,
    21,
  )
  expect(line.length).toBe(9.000004768371582)
  expect(line.duration).toBe(1.0000004768371582)
  expect(line.position(0.5)).toEqual([1.5, 0, 0])
  const curve = studioRoutePath(
    [
      [0, 0, 0],
      [1, 1, 0],
      [2, 0, 0],
    ],
    1,
    21,
  )
  expect(curve.position(0.25)).toEqual([0.5, 0.625, 0])
  expect(curve.position(0.5)).toEqual([1, 1, 0])
  expect(curve.position(1)).toEqual([2, 0, 0])
  const closed = studioRoutePath(
    [
      [0, 0, 0],
      [2, 0, 0],
      [2, 2, 0],
      [0, 0, 0],
    ],
    1,
    21,
  )
  expect(closed.position(1 / 6)).toEqual([0.875, -0.25, 0])
  expect(closed.position(0)).toEqual(closed.position(1))
})

it('retains a lead-in from a short previous endpoint, repeated points and native easing limits', () => {
  const knots: Vector[] = [
    [1, 0, 0],
    [2, 0, 0],
  ]
  const lead = studioRoutePath(knots, 2, 21, [0, 0, 0])
  expect(lead.position(0)).toEqual([0, 0, 0])
  expect(lead.position(0.5)).toEqual(knots[0])
  expect(studioRoutePath(knots, 2, 21, [1 + 1e-6, 0, 0]).position(0)).toEqual(knots[0])
  expect(studioRoutePath([knots[0]!, knots[0]!], 1, 21).duration).toBe(0)
  expect(studioRoutePath(knots, 1, 26).position(0.25)).toEqual(knots[0])
  expect(studioRoutePath(knots, 1, 27).position(0.75)).toEqual(knots[1])
  expect(studioRoutePath(knots, 1, 16).position(1)).toEqual([2 - 1 / 1024, 0, 0])
  expect(() => studioRoutePath(knots, 0, 21)).toThrow('speed')
  expect(() => studioRoutePath([[Infinity, 0, 0], knots[0]!], 1, 21)).toThrow('position')
  expect(() => studioRoutePath(knots, 1, 32)).toThrow('easing')
})

it('maps all 32 native easing IDs, including nonzero exponential endpoints', () => {
  const quarter = [
    1 / 16,
    7 / 16,
    1 / 8,
    1 / 64,
    37 / 64,
    1 / 16,
    1 / 256,
    175 / 256,
    1 / 32,
    1 / 1024,
    781 / 1024,
    1 / 64,
    0.076120496,
    0.382683456,
    0.146446615,
    0.005524272,
    0.823223293,
    0.015625,
    0.031754136,
    0.661437809,
    0.066987306,
    0.25,
    0.663336694,
    0.02734375,
    0.47265625,
    0.1171875,
    -0.064136565,
    0.817409694,
    -0.099681839,
    -0.005524272,
    0.911611676,
    -0.007812507,
  ]
  for (const [id, value] of quarter.entries()) {
    expect(studioRouteEase(id, 0.25)).toBeCloseTo(value, 7)
    expect(studioRouteEase(id, 0)).toBeCloseTo(id === 15 ? 1 / 1024 : id === 17 ? 1 / 2048 : 0, 7)
    expect(studioRouteEase(id, 1)).toBeCloseTo(
      id === 16 ? 1 - 1 / 1024 : id === 17 ? 1 - 1 / 2048 : 1,
      7,
    )
  }
  expect(() => studioRouteEase(21, NaN)).toThrow('progress')
})
