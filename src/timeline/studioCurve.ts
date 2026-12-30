import { combine, property, type Property } from './property'
import type { CurvePoint } from './curve'
import type { Rational } from './time'
import type { TimelineTrack } from './xml'

const f = Math.fround

/** Compile the single-precision Hermite coefficients used by Studio's
 * AnimationCurve. The polynomial is evaluated in seconds from the left key. */
export function studioCurve(points: readonly CurvePoint[]) {
  if (!points.length) return f
  const knots = points.map((p) => ({
    time: f(p.time),
    value: f(p.value),
    incoming: f(p.inTangent),
    outgoing: f(p.outTangent),
  }))
  const pieces = knots.slice(1).map((right, i) => {
    const left = knots[i]!
    const width = f(right.time - left.time)
    if (!(width > 0)) throw new Error('Ambiguous native Studio curve keys')
    if (!Number.isFinite(left.outgoing) || !Number.isFinite(right.incoming)) return () => left.value
    const inverse = f(1 / f(width * width))
    const rise = f(right.value - left.value)
    const start = f(width * left.outgoing)
    const end = f(width * right.incoming)
    // Keep the two subtractions separate. Regrouping changes the low bits
    // of the coefficients, which feed back into the next scaled delta.
    const a = f(f(f(f(f(start + end) - rise) - rise) * inverse) / width)
    const b = f(f(f(f(f(3 * rise) - start) - start) - end) * inverse)
    return (at: number) => {
      const dt = f(at - left.time)
      const slope = f(f(f(f(a * dt) + b) * dt) + left.outgoing)
      return f(f(slope * dt) + left.value)
    }
  })
  return (value: number) => {
    const at = f(value)
    if (at <= knots[0]!.time) return knots[0]!.value
    for (let i = 1; i < knots.length; i++) {
      if (at < knots[i]!.time) return pieces[i - 1]!(at)
      if (at === knots[i]!.time) return knots[i]!.value
    }
    return knots.at(-1)!.value
  }
}

interface NativeKey {
  readonly sourceTime: string
  readonly value: Property
  readonly curve: readonly CurvePoint[]
}

function rounded(value: Property): Property {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return f(value)
  if (value.length === 3) return [f(value[0]), f(value[1]), f(value[2])]
  return [f(value[0]), f(value[1]), f(value[2]), f(value[3])]
}

/** Timeline stores key instants in a SortedList<float,...>. Only its native
 * cursor uses this projection. Editing and project sampling retain exact keys. */
export function studioPropertySampler(keys: readonly NativeKey[], step = false) {
  const ordered = keys
    .map((key) => ({
      time: f(Number(key.sourceTime)),
      value: property(step ? key.value : rounded(key.value)),
      curve: studioCurve(key.curve),
    }))
    .sort((a, b) => a.time - b.time)
  if (!ordered.length) throw new Error('Missing native Studio keys')
  for (const [i, key] of ordered.entries()) {
    if (!Number.isFinite(key.time)) throw new Error('Invalid native Studio key')
    if (i && ordered[i - 1]!.time === key.time) throw new Error('Ambiguous native Studio keys')
  }
  return (cursor: Rational): Property => {
    const time = f(Number(cursor.numerator) / Number(cursor.denominator))
    let lo = 0,
      hi = ordered.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (ordered[mid]!.time <= time) lo = mid + 1
      else hi = mid
    }
    const left = ordered[Math.max(lo - 1, 0)]!
    const right = ordered[lo]
    if (step || lo === 0 || !right) return left.value
    // Mono stores the fraction and the interpolated result as floats, but
    // keeps the intermediate arithmetic within each expression at full precision.
    const fraction = f((time - left.time) / (right.time - left.time))
    return property(rounded(combine(left.value, right.value, left.curve(fraction))))
  }
}

export function studioTimeScaleSampler(track: TimelineTrack) {
  const sample = studioPropertySampler(
    track.keys.map((key) => {
      if (key.value === null) throw new Error('Missing Studio time scale')
      return { sourceTime: key.sourceTime, value: key.value, curve: key.curve }
    }),
  )
  return (cursor: Rational) => {
    const scale = sample(cursor)
    if (typeof scale !== 'number') throw new TypeError('Expected a Studio time scale')
    return scale
  }
}
