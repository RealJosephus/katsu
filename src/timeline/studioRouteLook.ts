import type { Quaternion, Vector } from '../assets/transforms'
import { unit } from './property'
import { studioRotation } from './studioRig'

const f = Math.fround
const degrees = 180 / Math.PI

/** Unity's ZXY decomposition moves roll into yaw at the poles. Keep the
 * intermediate matrix entries at float precision, especially near vertical. */
function angles([x, y, z, w]: Quaternion): Vector {
  const sine = Math.max(-1, Math.min(1, f(f(2 * w * x) - f(2 * y * z))))
  const pitch = Math.asin(sine) * degrees
  const xx = f(2 * x * x),
    yy = f(2 * y * y),
    zz = f(2 * z * z)
  const xz = f(2 * x * z),
    wy = f(2 * w * y)
  if (Math.abs(sine) > 0.999999)
    return [pitch, Math.atan2(f(wy - xz), f(1 - f(yy + zz))) * degrees, 0]
  return [
    pitch,
    Math.atan2(f(xz + wy), f(1 - f(xx + yy))) * degrees,
    Math.atan2(f(f(2 * x * y) + f(2 * w * z)), f(1 - f(xx + zz))) * degrees,
  ]
}

// The native look target is a point in world space with a fixed +Y up axis.
function facing(x: number, y: number, z: number): Quaternion | undefined {
  const length = f(Math.sqrt(f(f(f(x * x) + f(y * y)) + f(z * z))))
  if (length < f(1e-5)) return
  const inv = f(1 / length)
  x = f(x * inv)
  y = f(y * inv)
  z = f(z * inv)
  const horizontal = f(Math.sqrt(f(f(x * x) + f(z * z))))
  if (horizontal < 1e-6) return unit(-y, x, 0, 1 + z)

  // Columns of the look matrix are right, corrected up and forward.
  const rx = f(z / horizontal),
    rz = f(-x / horizontal)
  const ux = f(rz * y),
    uy = f(f(rx * z) - f(rz * x)),
    uz = f(-rx * y)
  const trace = f(f(rx + uy) + z)
  if (trace > 0) {
    const twiceW = f(Math.sqrt(f(1 + trace)))
    const k = f(0.5 / twiceW)
    return [f(f(uz - y) * k), f(f(x - rz) * k), f(-ux * k), twiceW / 2]
  }
  // With world up and a nonpositive trace, Y is the largest diagonal.
  const twiceY = f(Math.sqrt(f(f(f(uy - z) - rx) + 1)))
  const k = f(0.5 / twiceY)
  return [f(ux * k), twiceY / 2, f(f(uz + y) * k), f(f(x - rz) * k)]
}

export function studioRouteLook(
  rotation: Quaternion,
  position: Vector,
  target: Vector,
  orient: number,
  seconds: number,
): Quaternion {
  if (orient !== 0 && orient !== 1 && orient !== 2)
    throw new RangeError('Unknown Studio route orientation')
  if (seconds < 0 || !Number.isFinite(f(seconds))) throw new RangeError('Invalid Studio route step')
  if (!orient || !seconds) return rotation
  const goal = facing(
    f(target[0] - position[0]),
    f(target[1] - position[1]),
    f(target[2] - position[2]),
  )
  if (!goal) return rotation
  const from = angles(rotation),
    to = angles(goal)
  // LookUpdate starts with zero angular velocity on each call and uses
  // SmoothDampAngle with a 50 ms smoothing time on all three Euler axes.
  const x = (2 * f(seconds)) / f(0.05)
  const blend = 1 - (1 + x) / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  function turn(axis: 0 | 1 | 2) {
    const delta = to[axis] - from[axis]
    const wrapped = f(delta - 360 * Math.floor(delta / 360))
    return from[axis] + blend * (wrapped > 180 ? wrapped - 360 : wrapped)
  }
  const result = studioRotation([turn(0), turn(1), turn(2)])
  return orient === 2 ? studioRotation([from[0], angles(result)[1], from[2]]) : result
}
