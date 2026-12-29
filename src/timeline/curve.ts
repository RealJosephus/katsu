import { compareTime, difference, type Rational } from './time'
import { isTimeScale, type TimelineTrack } from './xml'

export interface CurvePoint {
  readonly time: number
  readonly value: number
  readonly inTangent: number
  readonly outTangent: number
}

/** Tangents are slopes in curve time. The weights may intentionally overshoot either endpoint. */
export function curveValue(points: readonly CurvePoint[], u: number) {
  if (!Number.isFinite(u)) throw new RangeError('Invalid curve position')
  if (points.length < 2) return u
  if (u <= points[0]!.time) return points[0]!.value
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    if (u > b.time) continue
    const width = b.time - a.time
    if (width <= 0) throw new RangeError('Curve times must increase')
    if (u === b.time) return b.value
    if (!Number.isFinite(a.outTangent) || !Number.isFinite(b.inTangent)) return a.value
    const t = (u - a.time) / width
    const s = 1 - t
    return (
      (1 + 2 * t) * s * s * a.value +
      t * s * s * width * a.outTangent +
      t * t * (1 + 2 * s) * b.value -
      t * t * s * width * b.inTangent
    )
  }
  return points.at(-1)!.value
}

/** Prepare an evaluation order without sorting the source records in place. */
export function timeScaleSampler(track: TimelineTrack) {
  if (!isTimeScale(track) || !track.keys.length)
    throw new Error('Expected a non-empty timeScale track')
  const ordered = track.keys.toSorted((a, b) => compareTime(a.time, b.time))
  for (let i = 1; i < ordered.length; i++) {
    if (compareTime(ordered[i - 1]!.time, ordered[i]!.time) === 0) {
      throw new Error('Ambiguous timeScale records at one instant')
    }
  }
  return (time: Rational) => {
    let lo = 0
    let hi = ordered.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (compareTime(ordered[mid]!.time, time) <= 0) lo = mid + 1
      else hi = mid
    }
    const a = ordered[Math.max(0, lo - 1)]!
    const b = ordered[lo]
    if (!b || lo === 0 || compareTime(time, a.time) === 0) return a.value!
    const elapsed = difference(time, a.time)
    const length = difference(b.time, a.time)
    const n = elapsed.numerator * length.denominator
    const d = elapsed.denominator * length.numerator
    // Round only the final fraction of this segment, after exact source-key selection.
    const shift = Math.min(1074, 53 + d.toString(2).length - n.toString(2).length)
    const scaled = n << BigInt(shift)
    const u = Number((scaled + d / 2n) / d) * 2 ** -shift
    return a.value! + (b.value! - a.value!) * curveValue(a.curve, u)
  }
}
