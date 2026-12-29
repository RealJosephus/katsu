export type Point = readonly [number, number, number]

export interface Bounds {
  readonly min: Point
  readonly max: Point
}

export interface Orbit {
  readonly target: Point
  /** Half the shorter side of the orthographic view, in source units. */
  readonly extent: number
  readonly depth: number
  readonly yaw: number
  readonly pitch: number
  /** Source-facing direction for right-handed avatars. Left-handed sources use +Z view depth. */
  readonly rightHandedFront?: '+Z' | '-Z'
}

export interface View {
  readonly width: number
  readonly height: number
  readonly right: Point
  readonly up: Point
  readonly forward: Point
  readonly camera: Orbit
  readonly unitsPerPixel: number
  readonly matrix: Float32Array<ArrayBuffer>
}

export function fit(
  bounds: readonly Bounds[],
  rightHandedFront?: Orbit['rightHandedFront'],
): Orbit {
  if (!bounds.length) throw new RangeError('Nothing visible to frame')
  function interval(i: 0 | 1 | 2) {
    let low = Infinity
    let high = -Infinity
    for (const { min, max } of bounds) {
      if (!Number.isFinite(min[i]) || !Number.isFinite(max[i]) || min[i] > max[i])
        throw new RangeError('Invalid geometry bounds')
      low = Math.min(low, min[i])
      high = Math.max(high, max[i])
    }
    return { center: (low + high) / 2, size: high - low }
  }
  const x = interval(0),
    y = interval(1),
    z = interval(2)
  const size = Math.max(x.size, y.size, z.size)
  if (!size) throw new RangeError('All vertices occupy a single point')
  return {
    target: [x.center, y.center, z.center],
    extent: size * 0.57,
    depth: size * 4,
    yaw: 0,
    pitch: 0,
    ...(rightHandedFront && { rightHandedFront }),
  }
}

function dot(a: Point, b: Point) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/** Apply source handedness and facing in the camera only, including the inverse pick ray. */
export function project(camera: Orbit, width: number, height: number): View {
  if (
    ![width, height].every((n) => Number.isSafeInteger(n) && n > 0) ||
    ![camera.yaw, camera.pitch, ...camera.target].every(Number.isFinite) ||
    ![camera.extent, camera.depth].every((v) => Number.isFinite(v) && v > 0)
  )
    throw new RangeError('Invalid camera or viewport')
  const sy = Math.sin(camera.yaw),
    cy = Math.cos(camera.yaw)
  const sp = Math.sin(camera.pitch),
    cp = Math.cos(camera.pitch)
  const horizontal = camera.rightHandedFront === '-Z' ? -1 : 1
  const depth = camera.rightHandedFront === '+Z' ? -1 : 1
  const right: Point = [horizontal * cy, 0, -depth * sy]
  const up: Point = [-horizontal * sp * sy, cp, -depth * sp * cy]
  const forward: Point = [horizontal * cp * sy, sp, depth * cp * cy]
  const unitsPerPixel = (camera.extent * 2) / Math.min(width, height)
  const x = 2 / (width * unitsPerPixel),
    y = 2 / (height * unitsPerPixel),
    z = 1 / camera.depth
  const matrix = Float32Array.of(
    right[0] * x,
    up[0] * y,
    forward[0] * z,
    0,
    0,
    up[1] * y,
    forward[1] * z,
    0,
    right[2] * x,
    up[2] * y,
    forward[2] * z,
    0,
    -dot(right, camera.target) * x,
    -dot(up, camera.target) * y,
    0.5 - dot(forward, camera.target) * z,
    1,
  )
  if (!matrix.every(Number.isFinite)) throw new RangeError('Projection exceeds float32 range')
  return { width, height, right, up, forward, camera, unitsPerPixel, matrix }
}

/** Input coordinates are measured from the top left, in physical pixels. */
export function unproject(view: View, x: number, y: number, depth: number): Point {
  const horizontal = (x - view.width / 2) * view.unitsPerPixel
  const vertical = (view.height / 2 - y) * view.unitsPerPixel
  const distance = (depth - 0.5) * view.camera.depth
  function component(i: 0 | 1 | 2) {
    return (
      view.camera.target[i] +
      horizontal * view.right[i] +
      vertical * view.up[i] +
      distance * view.forward[i]
    )
  }
  return [component(0), component(1), component(2)]
}

export function pan(view: View, dx: number, dy: number): Orbit {
  return { ...view.camera, target: unproject(view, view.width / 2 - dx, view.height / 2 - dy, 0.5) }
}

export function orbit(camera: Orbit, yaw: number, pitch: number): Orbit {
  return {
    ...camera,
    yaw: (camera.yaw + yaw) % (Math.PI * 2),
    pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, camera.pitch + pitch)),
  }
}

export function zoom(view: View, x: number, y: number, factor: number): Orbit {
  if (!Number.isFinite(factor) || factor <= 0) throw new RangeError('Invalid zoom')
  const camera = view.camera
  const extent = Math.max(camera.depth / 8192, Math.min(camera.depth, camera.extent * factor))
  const fraction = 1 - extent / camera.extent
  return { ...pan(view, (view.width / 2 - x) * fraction, (view.height / 2 - y) * fraction), extent }
}
