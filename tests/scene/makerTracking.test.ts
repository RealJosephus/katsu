import { expect, it } from 'vitest'
import { bindMakerTarget } from '../../src/scene/makerTracking'
import { initialMakerCamera, makerCameraPosition } from '../../src/scene/makerCamera'

const camera = makerCameraPosition(initialMakerCamera)
function node(name: string, parent: number) {
  return { name, parent, local: Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1) }
}
const nodes = [
  node('cf_s_head', -1),
  node('cf_s_spine03', -1),
  node('N_EyesLookTargetP', 0),
  node('N_NeckLookTargetP', 1),
  node('N_NeckLookTarget', 3),
  node('N_EyesLookTarget', 2),
]
const identity = () => Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
const eyes = bindMakerTarget(nodes, 'eyes')
const head = bindMakerTarget(nodes, 'neck')
const world = [identity(), identity()]

it('separates camera, animation and look-away patterns from the position of their common target', () => {
  expect(eyes(0, 0.3, camera, world)).toEqual({ pattern: 1, position: camera })
  expect(eyes(9, 0.3, camera, world)).toEqual({ pattern: 3, position: camera })
  expect(head(0, 0.3, camera, world)).toEqual({ pattern: 3, position: camera })
  expect(head(1, 0.3, camera, world)).toEqual({ pattern: 1, position: camera })
  expect(head(10, 0.3, camera, world)).toEqual({ pattern: 2, position: camera })
  const moved = makerCameraPosition({ ...initialMakerCamera, yaw: 90 })
  expect(eyes(0, 0, moved, world).position).toEqual(moved)
})

it('turns the two pivots clockwise from up in eight steps with independent radial offsets', () => {
  const d = Math.SQRT1_2
  const offsets = [
    [0, 1],
    [d, d],
    [1, 0],
    [d, -d],
    [0, -1],
    [-d, -d],
    [-1, 0],
    [-d, d],
  ] as const
  for (const [i, [x, y]] of offsets.entries()) {
    for (const [resolve, id, amount, height, depth] of [
      [eyes, i + 1, 0.75, 0.07, 2],
      [head, i + 2, 0.25, 0.27, 0.8],
    ] as const) {
      const result = resolve(id, amount, camera, world)
      expect(result.pattern).toBe(1)
      expect(result.position[0]).toBeCloseTo(amount * x, 6)
      expect(result.position[1]).toBeCloseTo(height + amount * y, 6)
      expect(result.position[2]).toBeCloseTo(depth, 6)
      expect(resolve(id, 0, camera, world).position).toEqual([
        0,
        Math.fround(height),
        Math.fround(depth),
      ])
    }
  }
})

it('uses each posed parent in full, including reflection, shear and the target pivot scale', () => {
  const own = nodes.map((n) => ({ ...n, local: n.local.slice() }))
  own[2]!.local.set([1, -0.5, 2], 7)
  const target = bindMakerTarget(own, 'eyes')
  const m = Float64Array.of(-2, 0, 0, 0, 0.25, 3, 0, 0, 0, -1, 1, 0, 5, -1, 2, 1)
  const pose = [m, identity()]
  const result = target(3, 0.5, camera, pose)
  expect(result.position[0]).toBeCloseTo(5.5175, 5)
  expect(result.position[1]).toBeCloseTo(-4.79, 5)
  expect(result.position[2]).toBe(6)
  m[12] = 12
  expect(target(3, 0.5, camera, pose).position[0]).toBeCloseTo(12.5175, 5)
  expect(head(3, 0.75, camera, pose)).toEqual(head(3, 0.75, camera, world))
})

it('rejects ambiguous targets, wrong parents, invalid rates and incomplete world poses', () => {
  expect(() => bindMakerTarget([...nodes, nodes[0]!], 'eyes')).toThrow(/node/)
  expect(() => bindMakerTarget([...nodes, nodes[5]!], 'eyes')).toThrow(/node/)
  expect(() =>
    bindMakerTarget(
      nodes.map((n, i) => (i === 3 ? { ...n, parent: 0 } : n)),
      'neck',
    ),
  ).toThrow(/node/)
  for (const n of [-1, 0.5, 10, NaN]) expect(() => eyes(n, 0.5, camera, world)).toThrow(/option/)
  for (const n of [-0.01, 1.1, Infinity, NaN])
    expect(() => head(1, n, camera, world)).toThrow(/amount/)
  expect(() => head(2, 0.5, camera, [identity()])).toThrow(/transform/)
  expect(() => head(0, 0.5, [1, 2, NaN], world)).toThrow(/camera/)
})
