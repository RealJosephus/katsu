import type { CurvePoint } from './curve'
import {
  addTime as add,
  compareTime,
  decimalTime,
  difference as sub,
  rational,
  scaleTime as mul,
  type Rational,
} from './time'
import type { TimelineKey } from './xml'

const zero = rational(0n)
const one = rational(1n)
const half = rational(1n, 2n)
const third = rational(1n, 3n)
const quarter = rational(1n, 4n)
const twice = rational(2n)
const triple = rational(3n)

interface Point {
  readonly time: Rational
  readonly value: Rational
}

type Primitive = (x: Rational) => Rational

/** Prefix areas are relative to the first point. Shift the result once so
 * reverse seeks and keys on either side of project zero use the same origin. */
function integral<T extends Point>(
  points: readonly T[],
  primitive: (a: T, b: T, width: Rational) => Primitive,
): Primitive {
  const first = points[0]
  if (!first) throw new Error('Empty speed curve')
  let total = zero
  const parts = points.slice(1).map((b, i) => {
    const a = points[i]!
    const width = sub(b.time, a.time)
    if (width.numerator <= 0n) throw new Error('Speed curve times must increase')
    const area = primitive(a, b, width)
    const base = total
    total = add(base, mul(width, area(one)))
    if (total.denominator.toString(2).length > 4096)
      throw new Error('Excessive speed curve precision')
    return { start: a.time, base, area, width }
  })
  const last = points.at(-1)!
  function at(time: Rational) {
    if (compareTime(time, first!.time) <= 0) return mul(first!.value, sub(time, first!.time))
    if (compareTime(time, last.time) >= 0) return add(total, mul(last.value, sub(time, last.time)))
    let lo = 0,
      hi = parts.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (compareTime(parts[mid]!.start, time) <= 0) lo = mid
      else hi = mid
    }
    const { start, base, area, width } = parts[lo]!
    const u = mul(sub(time, start), rational(width.denominator, width.numerator))
    return add(base, mul(width, area(u)))
  }
  const origin = at(zero)
  return (time) => sub(at(time), origin)
}

function easing(points: readonly CurvePoint[]): Primitive {
  if (points.length < 2) return (x) => mul(half, mul(x, x))
  const keys = points.map((p) => ({
    ...p,
    time: decimalTime(String(p.time)),
    value: decimalTime(String(p.value)),
  }))
  return integral(keys, (a, b, width) => {
    if (!Number.isFinite(a.outTangent) || !Number.isFinite(b.inTangent))
      return (x) => mul(x, a.value)
    const start = mul(width, decimalTime(String(a.outTangent)))
    const end = mul(width, decimalTime(String(b.inTangent)))
    const delta = sub(b.value, a.value)
    const quadratic = sub(sub(mul(triple, delta), mul(twice, start)), end)
    const cubic = sub(add(start, end), mul(twice, delta))
    // Antiderivative of the source Hermite polynomial on this interval.
    const c2 = mul(half, start),
      c3 = mul(third, quadratic),
      c4 = mul(quarter, cubic)
    return (x) => mul(x, add(a.value, mul(x, add(c2, mul(x, add(c3, mul(x, c4)))))))
  })
}

/** Elapsed animation seconds, including held speeds outside the key span. */
export function speedIntegral(keys: readonly TimelineKey[]): Primitive {
  const ordered = keys
    .map((k) => ({ time: k.time, value: decimalTime(k.attributes.value!), curve: k.curve }))
    .sort((a, b) => compareTime(a.time, b.time))
  return integral(ordered, (a, b) => {
    const area = easing(a.curve)
    const delta = sub(b.value, a.value)
    return (x) => add(mul(a.value, x), mul(delta, area(x)))
  })
}
