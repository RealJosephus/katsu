import { multiplyRotation, type Quaternion } from '../assets/transforms'
import { clamp, forward, rotate, scale } from './lookMath'
import type { MakerCamera } from './makerCamera'

const f = Math.fround
const identity: Quaternion = [0, 0, 0, 1]
const radians = f(Math.PI / 180)

function square(x: number) {
  return f(x * x)
}

function pairedLength(a: number, b: number, c: number, d: number) {
  const first = f(square(a) + square(b))
  const second = f(square(c) + square(d))
  return f(Math.sqrt(f(first + second)))
}

// Reduce to [-pi/4, pi/4] before evaluating the single-precision half
// angle. The ninth and tenth degree series reproduce the rotation input
// near the poles, where directly rounding Math.sin and Math.cos diverges.
function halfAngle(degrees: number) {
  let turn = degrees % 720
  if (turn < -360) turn += 720
  if (turn > 360) turn -= 720
  const angle = f(f(turn) * radians) / 2
  const quadrant = Math.round(angle / (Math.PI / 2))
  const x = angle - quadrant * (Math.PI / 2)
  const t = x * x
  const sine = f(x * (1 - t * (1 / 6 - t * (1 / 120 - t * (1 / 5040 - t / 362880)))))
  const cosine = f(1 - t * (1 / 2 - t * (1 / 24 - t * (1 / 720 - t * (1 / 40320 - t / 3628800)))))
  switch (quadrant & 3) {
    case 1:
      return [cosine, -sine] as const
    case 2:
      return [-sine, -cosine] as const
    case 3:
      return [-cosine, sine] as const
    default:
      return [sine, cosine] as const
  }
}

/** The local transform normalizes alternate lanes with different pairwise
 * sums. At high pitch, even one rounding step affects the next slider edit. */
function orientation(pitch: number, yaw: number): Quaternion {
  const [sx, cx] = halfAngle(pitch)
  const [sy, cy] = halfAngle(yaw)
  const x = f(sx * cy),
    y = f(cx * sy),
    z = f(-sx * sy),
    w = f(cx * cy)
  const xz = pairedLength(x, y, z, w)
  const yw = pairedLength(x, w, y, z)
  return [f(x / xz), f(y / yw), f(z / xz), f(w / yw)]
}

function degrees(angle: number) {
  const value = f(f(angle) * f(180 / Math.PI))
  return value < -0.0001 * f(180 / Math.PI) ? f(value + 360) : value
}

function elevation(sine: number) {
  const angle = Math.asin(clamp(sine, -1, 1))
  if (Math.abs(sine) < 0.5) return degrees(angle)
  // Round the residual from 45 degrees separately. The rounding error
  // accumulates during horizontal drags at high elevations.
  const offset = Math.sign(sine) * f(Math.PI / 4)
  return degrees(offset + f(angle - offset))
}

/** Reading the untouched Euler component uses a scalar normalization.
 * The slider values alone cannot reconstruct a sequence of edits. */
function euler([a, b, c, d]: Quaternion) {
  const length = f(Math.sqrt(f(f(f(square(a) + square(b)) + square(c)) + square(d))))
  const x = f(a / length),
    y = f(b / length),
    z = f(c / length),
    w = f(d / length)
  const sine = f(f(2 * x * w) - f(2 * y * z))
  const pitch = elevation(sine)
  // At a pole, take the heading from the right axis. Rereading the pitch
  // through many edits can reach this branch even with the 89 degree limit.
  const pole = Math.abs(sine) >= f(1 - 2e-6)
  const side = pole ? -f(2 * x * z) : f(2 * x * z)
  const diagonal = pole ? f(square(x) - square(z)) : f(square(z) - square(x))
  const yaw = degrees(Math.atan2(f(side + f(2 * y * w)), f(f(diagonal - square(y)) + square(w))))
  return { pitch, yaw }
}

/** Maker's directional light is attached to the camera. Slider changes
 * affect its local orientation immediately, independently of the card. */
export function createMakerLight(onChange?: () => void) {
  let x = 0.5,
    y = 0.5
  let local = identity
  return {
    get x() {
      return x
    },
    get y() {
      return y
    },
    set(axis: 'x' | 'y', value: number) {
      if ((axis !== 'x' && axis !== 'y') || !Number.isFinite(value) || value < 0 || value > 1)
        throw new RangeError('Invalid Maker light slider')
      const next = f(value)
      if (axis === 'x') {
        if (next === x) return
        x = next
        local = orientation(f(178 * x - 89), euler(local).yaw)
      } else {
        if (next === y) return
        y = next
        local = orientation(euler(local).pitch, f(360 * y - 180))
      }
      onChange?.()
    },
    reset() {
      if (local === identity) return
      x = y = 0.5
      local = identity
      onChange?.()
    },
    frame({ pitch, yaw }: Pick<MakerCamera, 'pitch' | 'yaw'>) {
      if (!Number.isFinite(f(pitch)) || !Number.isFinite(f(yaw)))
        throw new RangeError('Invalid Maker light camera')
      const [a, b, c, d] = multiplyRotation(orientation(pitch, yaw), local)
      const world: Quaternion = [f(a), f(b), f(c), f(d)]
      const ray = rotate(world, forward)
      return { local, world, forward: ray, toLight: scale(ray, -1) }
    },
  }
}
