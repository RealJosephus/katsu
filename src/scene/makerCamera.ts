import type { Point } from './camera'
import type { MeshBounds } from '../assets/mesh'

export interface MakerCamera {
  readonly target: Point
  readonly pitch: number
  readonly yaw: number
  readonly distance: number
  readonly fov: number
  readonly near: number
  readonly far: number
}

export const initialMakerCamera: MakerCamera = {
  target: [0, 1.246, 0],
  pitch: 0,
  yaw: 180,
  distance: 2.1,
  fov: 23,
  near: 0.01,
  far: 1000,
}

const f = Math.fround
const radians = (x: number) => f(f(x) * f(Math.PI / 180))

function axes({ pitch, yaw }: MakerCamera) {
  const sx = Math.sin(radians(pitch)),
    cx = Math.cos(radians(pitch))
  const sy = Math.sin(radians(yaw)),
    cy = Math.cos(radians(yaw))
  const right: Point = [cy, 0, -sy],
    up: Point = [sy * sx, cx, cy * sx]
  const forward: Point = [sy * cx, -sx, cy * cx]
  return { right, up, forward }
}

function dot(a: Point, b: Point) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function makerCameraPosition(camera: MakerCamera): Point {
  const { forward } = axes(camera)
  const at = (i: 0 | 1 | 2) => f(f(camera.target[i]) - f(forward[i] * f(camera.distance)))
  return [at(0), at(1), at(2)]
}

/** Convert the Maker's left-handed camera basis to WebGPU clip depth. */
export function makerClip(camera: MakerCamera) {
  // The host stores its camera in single precision. Use the same coordinates
  // before projection, including the first frame and a recalled JSON slot.
  const { fov, near, far } = camera
  const distance = f(camera.distance)
  const target: Point = [f(camera.target[0]), f(camera.target[1]), f(camera.target[2])]
  if (camera.distance < 0 || fov <= 0 || fov >= 180 || near <= 0 || far <= near)
    throw new Error('Invalid Maker frustum')
  const { right, up, forward } = axes(camera)
  const y = 1 / Math.tan(radians(fov) / 2),
    x = y / 1.2
  const depth = far / (far - near),
    offset = distance - dot(target, forward)
  const matrix = Float32Array.of(
    x * right[0],
    y * up[0],
    depth * forward[0],
    forward[0],
    x * right[1],
    y * up[1],
    depth * forward[1],
    forward[1],
    x * right[2],
    y * up[2],
    depth * forward[2],
    forward[2],
    -x * dot(target, right),
    -y * dot(target, up),
    depth * (offset - near),
    offset,
  )
  if (!matrix.every(Number.isFinite)) throw new Error('Invalid Maker projection')
  return matrix
}

export function makerZoom(camera: MakerCamera, steps: number) {
  if (!Number.isFinite(steps)) throw new Error('Invalid Maker wheel delta')
  return { ...camera, distance: Math.max(0, f(f(camera.distance) + f(steps * 0.2))) }
}

/** Clip a world-space AABB against the Maker camera. WebGPU's near plane
 * is z = 0. Keep intersections, including boxes enclosing the camera. */
export function makerFrustum(clip: Float32Array) {
  if (clip.length !== 16 || !clip.every(Number.isFinite)) throw new Error('Invalid Maker clip')
  function plane(axis: number, sign: number, w = 1) {
    const at = (col: number) => w * clip[col + 3]! + sign * clip[col + axis]!
    return [at(0), at(4), at(8), at(12)] as const
  }
  const planes = [
    plane(0, 1),
    plane(0, -1),
    plane(1, 1),
    plane(1, -1),
    plane(2, 1, 0),
    plane(2, -1),
  ]
  return ({ center, extent }: MeshBounds) => {
    if (
      center.length !== 3 ||
      extent.length !== 3 ||
      !center.every(Number.isFinite) ||
      !extent.every((v) => Number.isFinite(v) && v >= 0)
    )
      throw new Error('Invalid Maker camera bounds')
    const [x, y, z] = center,
      [a, b, c] = extent
    for (const [i, j, k, d] of planes) {
      const radius = Math.abs(i) * a + Math.abs(j) * b + Math.abs(k) * c
      if (i * x + j * y + k * z + d < -radius) return false
    }
    return true
  }
}

/** DOM buttons use bits 1, 2 and 4 for left, right and middle. X and Y
 * are displacements in the 1920-wide canvas, positive downwards. */
export function makerDrag(
  camera: MakerCamera,
  buttons: number,
  dx: number,
  dy: number,
): MakerCamera {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('Invalid Maker displacement')
  const left = buttons & 1,
    right = buttons & 2,
    middle = buttons & 4
  const x = f(dx * 0.1),
    y = f(-dy * 0.1)
  if (left && !right)
    return {
      ...camera,
      pitch: f(camera.pitch - 2 * y) % 360,
      yaw: f(camera.yaw + 2 * x) % 360,
    }
  const u = f(x * 0.05),
    v = f(y * 0.05)
  const [a, b, c] = camera.target
  if (right && !left)
    return {
      ...camera,
      target: [a, f(f(b) + v), c],
      distance: Math.max(0, f(f(camera.distance) + u)),
    }
  if (!middle && !(left && right)) return camera
  const basis = axes(camera)
  const vertical: Point = left && right ? basis.forward : basis.up
  const move = (j: 0 | 1 | 2) => f(f(camera.target[j]) + f(basis.right[j] * u + vertical[j] * v))
  return { ...camera, target: [move(0), move(1), move(2)] }
}
