import type { Quaternion, Vector } from '../assets/transforms'

const f = Math.fround
export interface StudioRouteBasis {
  readonly position: Vector
  readonly rotation: Quaternion
  readonly scale: Vector
}

// Keep the identity contribution separate from the rotation matrix. The
// native Transform uses (v + dx) + (dy + dz), including for inverse rotation.
// A single rounded translation error can change the heading at a short look-ahead.
function rotate([x, y, z, w]: Quaternion, [a, b, c]: Vector): Vector {
  const xx = f(2 * x * x),
    xy = f(2 * x * y),
    xz = f(2 * x * z)
  const yy = f(2 * y * y),
    yz = f(2 * y * z),
    zz = f(2 * z * z)
  const wx = f(2 * w * x),
    wy = f(2 * w * y),
    wz = f(2 * w * z)
  function component(v: number, dx: number, dy: number, dz: number) {
    return f(f(v + f(a * f(dx))) + f(f(b * f(dy)) + f(c * f(dz))))
  }
  return [
    component(a, -yy - zz, xy - wz, xz + wy),
    component(b, xy + wz, -xx - zz, yz - wx),
    component(c, xz - wy, yz + wx, -xx - yy),
  ]
}

/** The route owns a separate child transform. Studio sets its world position,
 * then reads it back through the parent before computing the look direction. */
export function studioRouteSpace(basis: StudioRouteBasis) {
  function rounded([a, b, c]: Vector): Vector {
    return [f(a), f(b), f(c)]
  }
  const q = basis.rotation
  const rotation: Quaternion = [f(q[0]), f(q[1]), f(q[2]), f(q[3])]
  const [x, y, z, w] = rotation
  const inverse: Quaternion = [-x, -y, -z, w]
  const [a, b, c] = rounded(basis.position)
  const [sx, sy, sz] = rounded(basis.scale)
  if (
    ![...rotation, a, b, c, sx, sy, sz, f(1 / sx), f(1 / sy), f(1 / sz)].every(Number.isFinite) ||
    !Math.hypot(...rotation)
  )
    throw new RangeError('Invalid Studio route parent transform')
  return {
    world([i, j, k]: Vector): Vector {
      const [u, v, t] = rotate(rotation, [f(f(i) * sx), f(f(j) * sy), f(f(k) * sz)])
      return [f(a + u), f(b + v), f(c + t)]
    },
    local([i, j, k]: Vector): Vector {
      const [u, v, t] = rotate(inverse, [f(f(i) - a), f(f(j) - b), f(f(k) - c)])
      return [f(u * f(1 / sx)), f(v * f(1 / sy)), f(t * f(1 / sz))]
    },
  }
}
