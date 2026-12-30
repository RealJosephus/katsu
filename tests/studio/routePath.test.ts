import { expect, it } from 'vitest'
import type { Vector } from '../../src/assets/transforms'
import { studioRouteEase } from '../../src/timeline/studioRouteEase'
import { studioRoutePath, studioRouteSegments } from '../../src/timeline/studioRoutePath'
import type { StudioRouteGuide } from '../../src/timeline/studioRoute'
import { studioRotation } from '../../src/timeline/studioRig'
import { studioRouteGeometry, studioRoutePlayback } from '../../src/timeline/studioRoutePlayback'
import { studioRouteLook } from '../../src/timeline/studioRouteLook'
import { studioRouteChain, studioRouteSpace } from '../../src/timeline/studioRouteSpace'
import { studioRouteRotation, studioRouteScales } from '../../src/timeline/studioRouteScale'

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

it('preserves transform order through a rotated child of a nonuniform mirrored parent', () => {
  const chain = studioRouteChain([
    { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 3, -4] },
    { position: [0, 1, 0], rotation: studioRouteRotation([0, 0, 45]), scale: [1, 1, 1] },
  ])
  expect(chain.position).toEqual([1, 3, 0])
  const space = studioRouteSpace(chain)
  const point = space.world([1, 0, 1])
  expect(point).toEqual([
    expect.closeTo(1 + Math.SQRT2, 5),
    expect.closeTo(3 + 3 * Math.SQRT1_2, 5),
    -4,
  ])
  expect(space.local(point)).toEqual([expect.closeTo(1, 5), expect.closeTo(0, 5), 1])
  expect(() => studioRouteChain([])).toThrow('Empty')
})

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

const parent = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const
function program(xs = [0, 3, 6]) {
  const points = xs.map((x, i) => {
    const source = guide(i, false, false)
    return {
      ...source,
      point: { ...source.point, position: [x, 0, 0] as const },
      speed: 9,
      easeType: 21,
    }
  })
  return { points, loop: false, orient: 0, ...studioRouteGeometry(parent, points) }
}

it('applies the previous percentage, discards excess time and preserves independent checkpoints', () => {
  const idle = studioRoutePlayback(program(), false)
  expect(idle.status).toBe('stopped')
  const start = idle.play()
  const a = start.advance(0.5)
  expect(a.position).toEqual([0, 0, 0])
  const b = a.advance(0.5)
  expect(b.position[0]).toBeCloseTo(1.5, 5)
  const paused = b.pause()
  expect(paused.advance(60)).toBe(paused)
  const c = paused.resume().advance(0.2)
  expect(c.position[0]).toBeLessThan(3)
  expect(c.elapsed).toBeGreaterThan(c.duration)
  expect(c.segment).toBe(0)
  const d = c.advance(0.1)
  expect(d).toMatchObject({ segment: 1, elapsed: 0, progress: 0, position: [3, 0, 0] })
  const end = d.advance(100).advance(0.1)
  expect(end).toMatchObject({ status: 'ended', position: [6, 0, 0], lookTarget: null })
  expect(end.advance(1)).toBe(end)
  expect(b.stop(false).position).toEqual(b.position)
  expect(b.stop(true).position).toEqual(idle.position)
  expect(end.play().advance(0.5).advance(0.5).position).toEqual(b.position)
  expect(start.elapsed).toBe(0)
  expect(() => a.advance(-1)).toThrow('step')
  expect(() => a.advance(NaN)).toThrow('step')
})

it('advances degenerate sections one at a time and wraps only after the closing segment', () => {
  expect(studioRoutePlayback(program([0]), true).status).toBe('stopped')
  const start = studioRoutePlayback({ ...program([0, 0, 3]), loop: true }, true)
  expect(start.duration).toBe(0)
  const first = start.advance(0.1)
  expect(first.segment).toBe(0)
  const next = first.advance(0.1)
  expect(next.segment).toBe(1)
  const back = next.advance(5).advance(0.1)
  expect(back).toMatchObject({ segment: 2, lap: 0, position: [3, 0, 0] })
  const again = back.advance(5).advance(0.1)
  expect(again).toMatchObject({ segment: 0, lap: 1, position: [0, 0, 0], duration: 0 })
})

it('reads evaluated guides only at launch and carries the child orientation with the parent', () => {
  const source = program()
  const solved = new Map([['p2', { ...parent, position: [9, 0, 0] as const }]])
  const geometry = studioRouteGeometry(parent, source.points, solved)
  const at = studioRoutePlayback(source, true).advance(2)
  const changed = at.advance(0.1, geometry)
  expect(changed.duration).toBeCloseTo(2, 5)
  expect(changed.advance(4).advance(0.1).position).toEqual([9, 0, 0])
  expect(at.advance(0.1).advance(4, geometry).advance(0.1).position).toEqual([6, 0, 0])
  const turned = { ...parent, rotation: studioRotation([0, 90, 0]) }
  const moving = studioRouteGeometry(turned, source.points)
  const pose = changed.advance(0.5, moving)
  expect(pose.position[0]).toBeCloseTo(3, 5)
  expect(pose.localPosition[2]).toBeCloseTo(3, 5)
  expect(pose.rotation[1]).toBeCloseTo(Math.SQRT1_2, 6)
  expect(pose.stop(true, moving).rotation).toEqual(moving.rotation)
  expect(pose.play().rotation).toEqual(moving.rotation)
})

it('cancels a pending look on a stop between update phases', () => {
  const start = studioRoutePlayback({ ...program(), orient: 1 }, true, 1 / 60)
  const moving = start.advance(1 / 24).advance(1 / 15)
  const held = moving.stop(false, undefined, 'update')
  expect(held.rotation).toEqual(moving.beforeLook)
  expect(held.rotation).not.toEqual(moving.rotation)
  expect(held.localPosition).toEqual(moving.localPosition)
  expect(held.advance(1 / 120)).toBe(held)
  const reset = moving.stop(true, undefined, 'update')
  expect(reset.beforePosition).toEqual(moving.localPosition)
  expect(reset.beforeLook).toEqual(moving.beforeLook)
  expect(reset.localPosition).toEqual([0, 0, 0])
  expect(reset.advance(0).beforePosition).toEqual(reset.localPosition)
})

it('looks ahead in world space with a fresh damped turn and optional yaw lock', () => {
  const { rotation: q, position: p } = parent
  const step = 1 / 30
  const launch = studioRoutePlayback({ ...program(), orient: 1 }, true, step)
  expect(launch.lookTarget?.[0]).toBeCloseTo(0.15, 6)
  expect(launch.beforeLook).toEqual(q)
  expect(launch.rotation[1]).toBeCloseTo(0.291585624, 6)
  expect(launch.rotation[3]).toBeCloseTo(0.956544757, 6)
  expect(studioRouteLook(q, p, [0, 1, 0], 1, step)[0]).toBeCloseTo(-0.291585624, 6)
  expect(studioRouteLook(q, p, [0, 1, 0], 2, step)).toEqual(q)
  expect(studioRouteLook(q, p, [0, 0, -1], 1, step)[1]).toBeCloseTo(0.5578294, 6)
  expect(studioRouteLook(q, p, p, 1, step)).toEqual(q)
  expect(studioRouteLook(q, p, [1, 0, 0], 1, 0)).toEqual(q)
  expect(() => studioRouteLook(q, p, p, 3, step)).toThrow('orientation')
})

it('rounds each native parent transform separately before reading the child position back', () => {
  const space = studioRouteSpace({
    position: [3, -1, 7],
    rotation: studioRotation([25, 80, -15]),
    scale: [1.25, 2, 0.75],
  })
  const world = space.world([1.5, -2, 4])
  expect(world).toEqual([4.002299785614014, -6.209377288818359, 6.38892936706543])
  expect(space.local(world)).toEqual([1.5, -1.9999998807907104, 4])
  expect(() => studioRouteSpace({ ...parent, scale: [1, 0, 1] })).toThrow('transform')
})

it('retains the native lane reductions when converting guide angles and projecting scale', () => {
  expect(studioRouteRotation([10, 10, 30])).toEqual([
    0.10633735358715057, 0.061393894255161285, 0.24951577186584473, 0.9605545401573181,
  ])
  expect(studioRouteRotation([0, 180, 0])[3]).toBe(-4.371138828673793e-8)
  expect(() => studioRouteRotation([0, NaN, 0])).toThrow('rotation')
  const step = studioRouteScales(studioRouteRotation([3, 5, 7]), studioRouteRotation([1, -3, 7]))
  const above = 1 + 2 ** -23,
    below = 1 - 2 ** -23
  expect(step()).toEqual({ root: [1, 1, 1], first: [1, 1, 1], other: [1, 1, 1] })
  const odd = step()
  expect(odd).toEqual({ root: [1, above, below], first: [1, below, above], other: [1, below, 1] })
  expect(step()).toEqual({ root: [1, 1, below], first: [1, 1, above], other: [1, above, 1] })
  expect(step()).toEqual(odd)
})
