import type { Quaternion } from '../assets/transforms'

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
