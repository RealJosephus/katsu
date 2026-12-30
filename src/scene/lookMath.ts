import type { Quaternion, Vector } from '../assets/transforms'

// The controllers store single precision vectors. A rounded dot product before
// acos matters at the center line, especially when deciding which side to avoid.
const f = Math.fround
export const forward: Vector = [0, 0, 1]
export const up: Vector = [0, 1, 0]
export const right: Vector = [1, 0, 0]

export function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value))
}

export function lerp(a: number, b: number, t: number) {
  return f(a + (b - a) * clamp(t))
}

export function vector(x: number, y: number, z: number): Vector {
  return [f(x), f(y), f(z)]
}

export function add(a: Vector, b: Vector): Vector {
  return vector(a[0] + b[0], a[1] + b[1], a[2] + b[2])
}

export function subtract(a: Vector, b: Vector): Vector {
  return vector(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export function scale(a: Vector, t: number): Vector {
  return vector(a[0] * t, a[1] * t, a[2] * t)
}

export function dot(a: Vector, b: Vector) {
  return f(a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
}

export function cross([a, b, c]: Vector, [x, y, z]: Vector): Vector {
  return vector(b * z - c * y, c * x - a * z, a * y - b * x)
}

export function magnitude(v: Vector) {
  return f(Math.sqrt(dot(v, v)))
}

export function normalized(v: Vector): Vector {
  const size = magnitude(v)
  return size > f(1e-5) ? scale(v, 1 / size) : [0, 0, 0]
}

export function planar(v: Vector, normal: Vector): Vector {
  const d = dot(normal, normal)
  if (!d) return v
  return subtract(v, scale(scale(normal, dot(v, normal)), 1 / d))
}

export function angle(a: Vector, b: Vector) {
  return f(f(Math.acos(clamp(dot(normalized(a), normalized(b)), -1, 1))) * f(180 / Math.PI))
}

export function angleAround(from: Vector, to: Vector, axis: Vector) {
  const a = planar(from, axis),
    b = planar(to, axis)
  return angle(a, b) * (dot(axis, cross(a, b)) < 0 ? -1 : 1)
}

export function inverse([x, y, z, w]: Quaternion): Quaternion {
  return [-x, -y, -z, w]
}

export function rotate([x, y, z, w]: Quaternion, [i, j, k]: Vector): Vector {
  const xx = f(2 * x * x),
    yy = f(2 * y * y),
    zz = f(2 * z * z)
  const xy = f(2 * x * y),
    xz = f(2 * x * z),
    yz = f(2 * y * z)
  const wx = f(2 * w * x),
    wy = f(2 * w * y),
    wz = f(2 * w * z)
  return vector(
    (1 - yy - zz) * i + (xy - wz) * j + (xz + wy) * k,
    (xy + wz) * i + (1 - xx - zz) * j + (yz - wx) * k,
    (xz - wy) * i + (yz + wx) * j + (1 - xx - yy) * k,
  )
}

export function axisAngle(axis: Vector, degrees: number): Quaternion {
  const theta = (degrees * Math.PI) / 360
  const [x, y, z] = scale(normalized(axis), Math.sin(theta))
  return [x, y, z, f(Math.cos(theta))]
}

export function unitRotation(q: Quaternion): Quaternion {
  const length = Math.hypot(...q)
  if (!Number.isFinite(length) || !length) throw new RangeError('Invalid Maker look rotation')
  return [f(q[0] / length), f(q[1] / length), f(q[2] / length), f(q[3] / length)]
}
