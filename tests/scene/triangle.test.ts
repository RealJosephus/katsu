import { expect, test } from 'vitest'
import { intersectSection } from '../../src/scene/triangle'
import { project, orbit, unproject } from '../../src/scene/camera'

const camera = { target: [0, 0, 0] as const, extent: 2, depth: 8, yaw: 0, pitch: 0 }
const view = project(camera, 101, 101)
const positions = Float32Array.of(-1, -1, -1, 1, -1, 1, 0, 1, 0, -1, -1, 1, 1, -1, 1, 0, 1, 1)
const indices = Uint16Array.of(3, 4, 5, 0, 1, 2)

test('recover a geometric intersection on a sloped face independently of raster depth', () => {
  const hit = intersectSection(view, 50, 50, 0.500008, positions, 3, indices, 0, 6)
  expect(hit).toEqual({
    triangle: 1,
    depth: 0.5,
    barycentric: [0.25, 0.25, 0.5],
    position: [0, 0, 0],
  })
  expect(unproject(view, 50.5, 50.5, 0.500008)[2]).toBeGreaterThan(0.00006)
  const cut = intersectSection(view, 50, 50, 0.5, positions, 3, indices, 3, 3)
  expect(cut).toMatchObject({ triangle: 0, depth: 0.5 })
})

test('exclude clipping, uncovered and unrelated layers, and handle both windings', () => {
  expect(intersectSection(view, 50, 50, 0.5, positions, 3, indices, 0, 3)).toBeNull()
  expect(intersectSection(view, 0, 0, 0.5, positions, 3, indices, 0, 6)).toBeNull()
  expect(
    intersectSection(view, 50, 50, 0.5, positions, 3, Uint16Array.of(1, 1, 2), 0, 3),
  ).toBeNull()
  expect(
    intersectSection(view, 50, 50, 0.5, positions, 3, Uint32Array.of(1, 0, 2), 0, 3)?.depth,
  ).toBe(0.5)
  const clipped = project({ ...camera, depth: 1 }, 101, 101)
  expect(intersectSection(clipped, 50, 50, 0.5, positions, 3, indices, 0, 3)).toBeNull()
})

test('resolve a rotated view and ignore the normal lanes of a GPU stream', () => {
  const rotated = project(orbit(camera, Math.PI / 2, 0), 101, 101)
  const vertices = Float32Array.of(
    1,
    -1,
    -1,
    1,
    1,
    0,
    0,
    0,
    1,
    -1,
    1,
    1,
    1,
    0,
    0,
    0,
    1,
    1,
    0,
    1,
    1,
    0,
    0,
    0,
  )
  const hit = intersectSection(rotated, 50, 50, 0.625, vertices, 8, Uint32Array.of(0, 1, 2), 0, 3)
  expect(hit?.position[0]).toBeCloseTo(1, 8)
  expect(hit?.position[1]).toBeCloseTo(0, 8)
  expect(hit?.position[2]).toBeCloseTo(0, 8)
})
