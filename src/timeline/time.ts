export interface Rational {
  readonly numerator: bigint
  readonly denominator: bigint
}

export type Rate = number | Rational

function magnitude(value: bigint) {
  return value < 0n ? -value : value
}

export function rational(numerator: bigint, denominator = 1n): Rational {
  if (!denominator) throw new RangeError('Zero denominator')
  let a = magnitude(numerator)
  let b = magnitude(denominator)
  while (b) [a, b] = [b, a % b]
  const factor = denominator < 0n ? -a : a
  return { numerator: numerator / factor, denominator: denominator / factor }
}

/** Decode the source spelling directly. Never pass the timestamp through a floating-point number. */
export function decimalTime(source: string): Rational {
  if (typeof source !== 'string') throw new TypeError('Expected a decimal timestamp')
  if (source.length > 128) throw new RangeError('Oversized timestamp')
  const match = /^([+-]?)(\d*\.?\d+|\d+\.)(?:[eE]([+-]?\d+))?$/.exec(source)
  if (!match) throw new Error('Invalid timestamp')
  const exponent = Number(match[3] ?? 0)
  if (Math.abs(exponent) > 128) throw new RangeError('Timestamp exponent out of range')
  const [whole, digits = ''] = match[2]!.split('.')
  const numerator = BigInt(whole + digits) * (match[1] === '-' ? -1n : 1n)
  const scale = digits.length - exponent
  return scale < 0
    ? rational(numerator * 10n ** BigInt(-scale))
    : rational(numerator, 10n ** BigInt(scale))
}

export function compareTime(a: Rational, b: Rational) {
  const diff = a.numerator * b.denominator - b.numerator * a.denominator
  return diff < 0n ? -1 : diff > 0n ? 1 : 0
}

export function difference(a: Rational, b: Rational) {
  return rational(
    a.numerator * b.denominator - b.numerator * a.denominator,
    a.denominator * b.denominator,
  )
}

export function addTime(a: Rational, b: Rational) {
  return rational(
    a.numerator * b.denominator + b.numerator * a.denominator,
    a.denominator * b.denominator,
  )
}

export function scaleTime(time: Rational, factor: Rational) {
  return rational(time.numerator * factor.numerator, time.denominator * factor.denominator)
}

function asRate(rate: Rate): Rational {
  if (typeof rate === 'number') {
    if (!Number.isSafeInteger(rate) || rate <= 0)
      throw new RangeError('Expected a positive integer or rational frame rate')
    return rational(BigInt(rate))
  }
  if (rate.numerator <= 0n || rate.denominator <= 0n) throw new RangeError('Invalid frame rate')
  return rate
}

export function frameTime(frame: bigint, rate: Rate, origin?: Rational) {
  const fps = asRate(rate)
  const offset = rational(frame * fps.denominator, fps.numerator)
  return origin ? addTime(origin, offset) : offset
}

/** Nearest frame with ties to even, including on the negative side of the origin. */
export function frameAt(time: Rational, rate: Rate, origin?: Rational) {
  const fps = asRate(rate)
  const relative = origin ? difference(time, origin) : time
  const n = magnitude(relative.numerator) * fps.numerator
  const d = relative.denominator * fps.denominator
  const whole = n / d
  const twice = (n % d) * 2n
  const rounded = twice > d || (twice === d && whole % 2n !== 0n) ? whole + 1n : whole
  return relative.numerator < 0n ? -rounded : rounded
}

/** Wrap an absolute time into [start, end), even when seeking before the first iteration. */
export function loopTime(time: Rational, start: Rational, end: Rational) {
  const length = difference(end, start)
  if (length.numerator <= 0n) throw new RangeError('Loop must have positive duration')
  const elapsed = difference(time, start)
  const period = length.numerator * elapsed.denominator
  const remainder = (((elapsed.numerator * length.denominator) % period) + period) % period
  const scale = elapsed.denominator * length.denominator
  return rational(
    start.numerator * scale + remainder * start.denominator,
    start.denominator * scale,
  )
}

export interface TimedRecord {
  readonly id: string
  readonly time: Rational
}

export interface Collision {
  readonly frame: bigint
  readonly keyIds: readonly string[]
  readonly extra: number
}

/** Report only new overlaps. Records already sharing a source instant remain independent. */
export function collisions(
  track: { readonly keys: readonly TimedRecord[] },
  rate: Rate,
  origin?: Rational,
): readonly Collision[] {
  const fps = asRate(rate)
  const cells = new Map<bigint, { ids: string[]; instants: Set<string> }>()
  for (const key of track.keys) {
    const frame = frameAt(key.time, fps, origin)
    let cell = cells.get(frame)
    if (!cell) {
      cell = { ids: [], instants: new Set<string>() }
      cells.set(frame, cell)
    }
    const instant = rational(key.time.numerator, key.time.denominator)
    cell.ids.push(key.id)
    cell.instants.add(instant.numerator + '/' + instant.denominator)
  }
  const result: Collision[] = []
  for (const [frame, { ids, instants }] of cells) {
    if (instants.size > 1) result.push({ frame, keyIds: ids, extra: instants.size - 1 })
  }
  return result
}
