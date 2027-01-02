import { transformRotation, type Quaternion } from '../assets/transforms'

/** Body tilt writes pitch and yaw through single-precision half angles.
 * The native Transform then normalizes the quaternion before simulation. */
export function makerBodyTilt(pitch: number, yaw = 0): Quaternion {
  const f = Math.fround
  const degrees = f(Math.PI / 360)
  const x = f(f(pitch) * degrees),
    y = f(f(yaw) * degrees)
  const sx = f(Math.sin(x)),
    cx = f(Math.cos(x)),
    sy = f(Math.sin(y)),
    cy = f(Math.cos(y))
  return transformRotation([f(sx * cy), f(cx * sy), f(-sx * sy), f(cx * cy)])
}

/** Unity local Euler angles in degrees, applied in Z, X, Y order. */
export function makerEuler(x: number, y: number, z: number): Quaternion {
  const u = Math.PI / 360
  const a = Math.sin(x * u),
    b = Math.sin(y * u),
    c = Math.sin(z * u)
  const d = Math.cos(x * u),
    e = Math.cos(y * u),
    f = Math.cos(z * u)
  return [
    e * a * f + b * d * c,
    b * d * f - e * a * c,
    e * d * c - b * a * f,
    e * d * f + b * a * c,
  ]
}
