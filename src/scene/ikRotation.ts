import type { Quaternion, Vector } from '../assets/transforms'
import { scale, vector } from './lookMath'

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
  const x = q[0]!,
    y = q[1]!,
    z = q[2]!,
    w = q[3]!
  const size = f(Math.sqrt(f(squared([x, y, z]) + f(w * w))))
  if (!size || !Number.isFinite(size)) throw new Error('Invalid IK orientation')
  return [f(x / size), f(y / size), f(z / size), f(w / size)]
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
  if (!d) return z >= 0 ? [0, 0, 0, 1] : [0, 1, 0, 0]
  const h = f(f(1 - z) / d)
  const xy = -f(f(x * y) * h)
  return orientation(
    vector(z + f(f(h * y) * y), xy, -x),
    vector(xy, z + f(f(h * x) * x), -y),
    forward,
  )
}
