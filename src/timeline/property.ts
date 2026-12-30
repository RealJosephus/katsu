import { multiplyRotation, type Quaternion, type Vector } from '../assets/transforms'
import { curveValue, segments, type CurvePoint } from './curve'
import type { Rational, TimedRecord } from './time'

export type Property = number | boolean | Vector | Quaternion

export interface PropertyKey extends TimedRecord {
  readonly value: Property
  readonly curve?: readonly CurvePoint[]
}

export function unit(x: number, y: number, z: number, w: number): Quaternion {
  const size = Math.hypot(x, y, z, w)
  if (!Number.isFinite(size) || !size) throw new RangeError('Invalid rotation quaternion')
  return [x / size, y / size, z / size, w / size]
}

/** Keep all authored values, including signed weights. Only rotations need normalization. */
export function property(value: Property): Property {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('Non-finite property')
    return value
  }
  if (value.length === 4) return Object.freeze(unit(...value))
  if (value.length !== 3 || !value.every(Number.isFinite)) throw new RangeError('Invalid vector')
  return Object.freeze([...value] as const)
}

export function slerp(a: Quaternion, b: Quaternion, t: number) {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
  const sign = dot < 0 ? -1 : 1
  const cosine = Math.min(1, Math.abs(dot))
  // Use the orthogonal component to retain small angles. The curve can extrapolate.
  const x = sign * b[0] - cosine * a[0]
  const y = sign * b[1] - cosine * a[1]
  const z = sign * b[2] - cosine * a[2]
  const w = sign * b[3] - cosine * a[3]
  const sine = Math.hypot(x, y, z, w)
  if (!sine) return a
  const angle = Math.atan2(sine, cosine) * t
  const c = Math.cos(angle)
  const s = Math.sin(angle) / sine
  return unit(c * a[0] + s * x, c * a[1] + s * y, c * a[2] + s * z, c * a[3] + s * w)
}

export function combine(a: Property, b: Property, t: number, additive = false): Property {
  if (!Number.isFinite(t)) throw new RangeError('Non-finite property weight')
  if (typeof a === 'number' && typeof b === 'number') return a + (additive ? b : b - a) * t
  if (typeof a === 'object' && typeof b === 'object') {
    if (a.length === 3 && b.length === 3) {
      const component = (i: 0 | 1 | 2) => a[i] + (additive ? b[i] : b[i] - a[i]) * t
      return [component(0), component(1), component(2)]
    }
    if (a.length === 4 && b.length === 4)
      return additive ? multiplyRotation(a, slerp([0, 0, 0, 1], b, t)) : slerp(a, b, t)
  }
  throw new TypeError('Incompatible property blend')
}

/** Use the original key on a step or an exact hit, even for an overshooting curve. */
export function propertySampler(keys: readonly PropertyKey[], step = false) {
  const prepared = keys.map((key) => ({ ...key, value: property(key.value) }))
  const first = prepared[0]?.value
  for (const { value } of prepared) {
    if (
      typeof value !== typeof first ||
      (typeof first === 'object' && typeof value === 'object' && value.length !== first.length)
    )
      throw new TypeError('Inconsistent property keys')
  }
  const segment = segments(prepared, 'property')
  return (time: Rational) => {
    const { left, right, fraction } = segment(time)
    if (left === right || step || typeof left.value === 'boolean') return left.value
    const weight = left.curve ? curveValue(left.curve, fraction) : fraction
    return property(combine(left.value, right.value, weight))
  }
}
