import { expect, it } from 'vitest'
import { transformMatrix } from '../../src/assets/transforms'
import {
  createWardrobeBounds,
  wardrobeLocalBounds,
  wardrobeWorldBounds,
} from '../../src/scene/wardrobeBounds'

const unit = [0, 0, 0, 1] as const
const translation = (x: number, y = 0, z = 0) =>
  transformMatrix({ id: 'pose', position: [x, y, z], rotation: unit, scale: [1, 1, 1] })
const mesh = {
  positions: Float32Array.of(0, 0, 0, 2, 4, 0),
  joints: Int32Array.of(0, 0, 0, 0, 0, 1, 0, 0),
  weights: Float32Array.of(1, 0, 0, 0, 1, 1e-12, 0, 0),
  inverseBind: Float32Array.of(...translation(0), ...translation(-5)),
}
const assigned = { center: [1, 2, -3], extent: [2, 4, 1] } as const

it('evaluates per-slot influence boxes again after each pose and keeps small positive weights', () => {
  const bounds = createWardrobeBounds(mesh, [1, 2], 0, true)
  expect(bounds.joints).toEqual([
    { bone: 1, box: { center: [1, 2, 0], extent: [1, 2, 0] } },
    { bone: 2, box: { center: [-3, 4, 0], extent: [0, 0, 0] } },
  ])
  const pose = [translation(10), translation(0), translation(9)]
  const initial = wardrobeWorldBounds(bounds, pose)
  expect(initial).toEqual({ center: [3, 2, 0], extent: [3, 2, 0] })
  expect(wardrobeLocalBounds(bounds, pose, unit)).toEqual({ center: [-7, 2, 0], extent: [3, 2, 0] })
  pose[2] = translation(-1)
  expect(wardrobeWorldBounds(bounds, pose)).toEqual({ center: [-1, 2, 0], extent: [3, 2, 0] })
  expect(initial.center).toEqual([3, 2, 0])
})

it('encloses points in bind space before transforming the box to the posed axes', () => {
  const inverse = translation(0)
  inverse[4] = 1
  const pose = translation(0)
  pose[4] = -1
  const input = {
    ...mesh,
    weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0),
    inverseBind: Float32Array.from(inverse),
  }
  const bounds = createWardrobeBounds(input, [0], 0, true)
  expect(wardrobeWorldBounds(bounds, [pose])).toEqual({ center: [1, 2, 0], extent: [5, 2, 0] })
})

it('uses a missing joint box only for partial palettes, including a lone unweighted target', () => {
  const pose = [translation(7)]
  const partial = createWardrobeBounds(mesh, [0, -1], 0, true)
  expect(wardrobeWorldBounds(partial, pose)).toEqual({ center: [3, 2, 0], extent: [6, 2, 0] })
  const unweighted = createWardrobeBounds(mesh, [-1, -1, 0], 0, true)
  expect(wardrobeWorldBounds(unweighted, pose)).toEqual({
    center: [-0.5, 2, 0],
    extent: [2.5, 2, 0],
  })
  const negative = createWardrobeBounds(
    { ...mesh, weights: Float32Array.of(1, 0, 0, 0, 1, -0.1, 0, 0) },
    [0, -1],
    0,
    true,
  )
  expect(wardrobeWorldBounds(negative, pose)).toEqual({ center: [8, 2, 0], extent: [1, 2, 0] })
})

it('keeps the assigned local box when updates are off and removes root rotation when all slots are empty', () => {
  const root = translation(1, 3)
  root[0] = -2
  root[4] = 1
  const fixed = createWardrobeBounds(mesh, [0, 0], 4n, false)
  const empty = createWardrobeBounds(mesh, [-1, -1], 0, true)
  const options = { assigned, source: new Map([[4n, root]]) }
  const world = { center: [1, 5, -3], extent: [8, 4, 1] }
  expect(wardrobeWorldBounds(fixed, [], options)).toEqual(world)
  expect(wardrobeLocalBounds(fixed, [], unit, options)).toEqual(assigned)
  expect(wardrobeWorldBounds(empty, [root], options)).toEqual(world)
  expect(wardrobeLocalBounds(empty, [root], unit, options)).toEqual({
    center: [0, 2, -3],
    extent: [8, 4, 1],
  })
  const turn = [0, 0, Math.SQRT1_2, Math.SQRT1_2] as const
  const rotated = transformMatrix({
    id: 'root',
    position: [1, 3, 2],
    rotation: turn,
    scale: [-2, 3, 1],
  })
  const local = wardrobeLocalBounds(empty, [rotated], turn, { assigned })
  expect(local.center).toEqual([-2, 6, -3].map((v) => expect.closeTo(v, 12)))
  expect(local.extent).toEqual([4, 12, 1].map((v) => expect.closeTo(v, 12)))
})

it('refuses bad poses, incomplete bindings and unusable input volumes', () => {
  const fixed = createWardrobeBounds(mesh, [0, 0], 0, false)
  const dynamic = createWardrobeBounds(mesh, [0, 1], 0, true)
  const pose = [translation(0)]
  expect(() => wardrobeWorldBounds(dynamic, pose)).toThrow('matrix')
  expect(() => wardrobeWorldBounds(fixed, [new Float64Array(16)])).toThrow('matrix')
  expect(() =>
    wardrobeWorldBounds(fixed, pose, { assigned: { ...assigned, extent: [1, -1, 2] } }),
  ).toThrow('bounds')
  expect(() => wardrobeLocalBounds(dynamic, pose, [0, 0, 0, 0])).toThrow('rotation')
  expect(() => createWardrobeBounds(mesh, [0], 0, true)).toThrow('slot')
  expect(() => createWardrobeBounds(mesh, [-2, 1], 0, true)).toThrow('target')
  expect(() =>
    createWardrobeBounds({ ...mesh, joints: new Int32Array(2) }, [0, 1], 0, true),
  ).toThrow('geometry')
  expect(() =>
    createWardrobeBounds({ ...mesh, weights: new Float32Array(8).fill(NaN) }, [0, 1], 0, true),
  ).toThrow('weight')
})
