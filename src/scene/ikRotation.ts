import { multiplyRotation, type Quaternion, type Vector } from '../assets/transforms'
import { add, angle, clamp, scale, subtract, vector } from './lookMath'

const f = Math.fround

// Native orientation construction rounds each product and sum. The managed
// vector operations used by the distance solver round at different boundaries.
function squared([x, y, z]: Vector) {
  return f(f(f(x * x) + f(y * y)) + f(z * z))
}

function divide(v: Vector, length: number) {
  return scale(v, 1 / length)
}

function cross([x, y, z]: Vector, [u, v, w]: Vector) {
  return vector(f(y * w) - f(z * v), f(z * u) - f(x * w), f(x * v) - f(y * u))
}

export function ikProduct(a: Quaternion, b: Quaternion): Quaternion {
  const [x, y, z, w] = multiplyRotation(a, b)
  return [f(x), f(y), f(z), f(w)]
}

function dot(a: Vector, b: Vector) {
  return f(f(f(a[0] * b[0]) + f(a[1] * b[1])) + f(a[2] * b[2]))
}

function perpendicular([x, y, z]: Vector): Vector {
  return Math.abs(z) > Math.SQRT1_2
    ? divide([0, -z, y], f(Math.sqrt(f(f(y * y) + f(z * z)))))
    : divide([-y, x, 0], f(Math.sqrt(f(f(x * x) + f(y * y)))))
}

export function ikTangent(normal: Vector, direction: Vector): Vector {
  const length = f(Math.sqrt(squared(normal)))
  const n: Vector = length > 1e-5 ? divide(normal, length) : [1, 0, 0]
  const tangent = subtract(direction, scale(n, dot(n, direction)))
  const size = f(Math.sqrt(squared(tangent)))
  return size > 1e-5 ? divide(tangent, size) : perpendicular(n)
}

/** Resolve swing and twist separately. For an almost aligned segment
 * the native shortest-arc rotation is exactly the identity. */
export function ikFromTo(from: Vector, to: Vector): Quaternion {
  const a = f(Math.sqrt(squared(from))),
    b = f(Math.sqrt(squared(to)))
  if (a < 1e-5 || b < 1e-5) return [0, 0, 0, 1]
  const u = divide(from, a),
    v = divide(to, b)
  const e = dot(u, v)
  if (e > f(0.999999)) return [0, 0, 0, 1]
  if (e < f(-0.999999)) {
    // An antiparallel pair leaves its turn axis ambiguous. Project the
    // horizontal axis into the source plane, with vertical as its fallback.
    const tangent: Vector = Math.abs(u[1]) + Math.abs(u[2]) < 1e-5 ? [0, 1, 0] : [1, 0, 0]
    const axis = cross(u, cross(tangent, u))
    return [...divide(axis, f(Math.sqrt(squared(axis)))), 0]
  }
  const axis = cross(u, v)
  const [x, y, z] = axis
  const h = f(f(1 - e) / squared(axis))
  const xy = f(f(x * y) * h),
    xz = f(f(x * z) * h),
    yz = f(f(y * z) * h)
  return orientation(
    vector(e + f(f(h * x) * x), xy + z, xz - y),
    vector(xy - z, e + f(f(h * y) * y), yz + x),
    vector(xz + y, yz - x, e + f(f(h * z) * z)),
  )
}

function orientation(right: Vector, up: Vector, forward: Vector): Quaternion {
  const trace = f(f(right[0] + up[1]) + forward[2])
  const q = [0, 0, 0, 0]
  if (trace > 0) {
    const s = f(Math.sqrt(f(trace + 1)))
    const k = f(0.5 / s)
    q[0] = f(f(up[2] - forward[1]) * k)
    q[1] = f(f(forward[0] - right[2]) * k)
    q[2] = f(f(right[1] - up[0]) * k)
    q[3] = f(0.5 * s)
  } else {
    const axes = [right, up, forward]
    let i = up[1] > right[0] ? 1 : 0
    if (forward[2] > axes[i]![i]!) i = 2
    const j = (i + 1) % 3
    const k = (j + 1) % 3
    const a = axes[i]!,
      b = axes[j]!,
      c = axes[k]!
    const s = f(Math.sqrt(f(f(f(a[i]! - b[j]!) - c[k]!) + 1)))
    const t = f(0.5 / s)
    q[i] = f(0.5 * s)
    q[j] = f(f(a[j]! + b[i]!) * t)
    q[k] = f(f(a[k]! + c[i]!) * t)
    q[3] = f(f(b[k]! - c[j]!) * t)
  }
  return ikUnit([q[0]!, q[1]!, q[2]!, q[3]!])
}

export function ikUnit([x, y, z, w]: Quaternion): Quaternion {
  const size = f(Math.sqrt(f(squared([x, y, z]) + f(w * w))))
  if (!size || !Number.isFinite(size)) throw new Error('Invalid IK orientation')
  return [f(x / size), f(y / size), f(z / size), f(w / size)]
}

/** Limit the bend before measuring lengths. The angular threshold uses
 * the controller's angle, while the spherical interpolation divides the
 * raw dot product by the product of lengths in native precision. */
export function limitIkDirection(normal: Vector, direction: Vector) {
  const weight = f(0.505)
  const fraction = f(1 - angle(normal, direction) / 180)
  if (fraction > weight) return direction
  const bias = f(clamp(1 - (weight - fraction) / (1 - fraction)))
  const t = f(bias * f(clamp(fraction / weight)))
  const a = f(Math.sqrt(squared(normal))),
    b = f(Math.sqrt(squared(direction)))
  if (!a || !b) return add(scale(normal, 1 - t), scale(direction, t))
  const u = divide(normal, a)
  const cosine = clamp(f(dot(normal, direction) / f(a * b)), -1, 1)
  const axis = cross(normal, direction)
  const width = f(Math.sqrt(squared(axis)))
  // Spherical interpolation switches to a stable half-turn sooner
  // than the shortest-arc rotation used for the subsequent swing.
  const opposite = cosine < f(-0.99999)
  const [x, y, z] = !opposite && width > 0 ? divide(axis, width) : perpendicular(u)
  const step = f(f(opposite ? Math.PI : Math.acos(cosine)) * t)
  const c = f(Math.cos(step)),
    h = f(1 - c)
  const [sx, sy, sz] = scale([x, y, z], f(Math.sin(step)))
  const xy = f(f(x * y) * h),
    xz = f(f(x * z) * h),
    yz = f(f(y * z) * h)
  const diagonal = (n: number) => f(c + f(f(n * n) * h))
  const v: Vector = [
    dot(u, vector(diagonal(x), xy - sz, xz + sy)),
    dot(u, vector(xy + sz, diagonal(y), yz - sx)),
    dot(u, vector(xz - sy, yz + sx, diagonal(z))),
  ]
  return scale(v, f(f(a * f(1 - t)) + f(b * t)))
}

/** A vanishing bend plane uses the shortest rotation from the forward
 * axis. Keeping a previous plane here would make seeking history dependent. */
export function ikLookRotation(direction: Vector, hint: Vector): Quaternion {
  const length = f(Math.sqrt(squared(direction)))
  if (length < 1e-5) return [0, 0, 0, 1]
  const forward = divide(direction, length)
  const side = cross(hint, forward)
  const width = f(Math.sqrt(squared(side)))
  if (width >= 1e-5) {
    const right = divide(side, width)
    return orientation(right, cross(forward, right), forward)
  }

  const [x, y, z] = forward
  const d = f(f(x * x) + f(y * y))
  if (!d) return z >= 0 ? [0, 0, 0, 1] : [1, 0, 0, 0]
  const h = f(f(1 - z) / d)
  const xy = -f(f(x * y) * h)
  return orientation(
    vector(z + f(f(h * y) * y), xy, -x),
    vector(xy, z + f(f(h * x) * x), -y),
    forward,
  )
}
