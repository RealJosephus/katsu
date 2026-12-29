import { unproject, type Point, type View } from './camera'

export interface TriangleHit {
  /** Triangle within the selected submesh, in draw order. */
  readonly triangle: number
  readonly barycentric: Point
  readonly position: Point
  readonly depth: number
}

/**
 * Raster depth is interpolated at device subpixel precision. Intersect the actual
 * deformed triangles in the picked section to recover a point on the source surface.
 * An edge covered only after raster snapping may have no geometric intersection.
 */
export function intersectSection(
  view: View,
  x: number,
  y: number,
  depth: number,
  vertices: Float32Array,
  stride: number,
  indices: Uint16Array | Uint32Array,
  first: number,
  count: number,
): TriangleHit | null {
  const { right, up, forward, camera, unitsPerPixel } = view
  const origin = unproject(view, x + 0.5, y + 0.5, 0.5)
  const projected = new Float64Array((vertices.length / stride) * 3)
  for (let i = 0, k = 0; i < vertices.length; i += stride, k += 3) {
    const dx = vertices[i]! - origin[0],
      dy = vertices[i + 1]! - origin[1],
      dz = vertices[i + 2]! - origin[2]
    projected[k] = dx * right[0] + dy * right[1] + dz * right[2]
    projected[k + 1] = dx * up[0] + dy * up[1] + dz * up[2]
    projected[k + 2] = dx * forward[0] + dy * forward[1] + dz * forward[2]
  }
  let best: TriangleHit | null = null
  let error = Infinity
  for (let i = first; i < first + count; i += 3) {
    const a = indices[i]! * 3,
      b = indices[i + 1]! * 3,
      c = indices[i + 2]! * 3
    const px = projected[a]!,
      py = projected[a + 1]!,
      pz = projected[a + 2]!
    const ux = projected[b]! - px,
      uy = projected[b + 1]! - py
    const vx = projected[c]! - px,
      vy = projected[c + 1]! - py
    const det = ux * vy - uy * vx
    if (!det) continue
    const u = (py * vx - px * vy) / det
    const v = (px * uy - py * ux) / det
    if (u < 0 || v < 0 || u + v > 1) continue
    const uz = projected[b + 2]! - pz,
      vz = projected[c + 2]! - pz
    const z = pz + u * uz + v * vz
    const candidate = 0.5 + z / camera.depth
    const difference = Math.abs(depth - candidate)
    if (!(candidate >= 0 && candidate <= 1) || difference > error) continue
    // Do not jump to a remote layer of the same mesh at a silhouette.
    // Bound the uncertainty by the depth span of a pixel on this plane.
    const slope = (Math.abs(uz * vy - vz * uy) + Math.abs(vz * ux - uz * vx)) / Math.abs(det)
    if (difference > (unitsPerPixel * slope) / camera.depth + 2 ** -21) continue
    error = difference
    best = {
      triangle: (i - first) / 3,
      barycentric: [1 - u - v, u, v],
      depth: candidate,
      position: [
        origin[0] + forward[0] * z,
        origin[1] + forward[1] * z,
        origin[2] + forward[2] * z,
      ],
    }
  }
  return best
}
