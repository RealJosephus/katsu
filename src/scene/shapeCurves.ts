import type { ShapeTable, ShapeBinding } from '../assets/makerCurves'

export type ShapeValues = Float32Array | Float64Array
export type ShapeFactors = ReadonlyMap<string, Float64Array>
type KeyTime = 'continuous' | 'single'

export function shapeInterval(value: number, time: KeyTime = 'continuous') {
  // The original body controller stores the cursor as a single before
  // selecting an interval. Calibrated response curves use continuous time.
  const pos = time === 'single' ? Math.fround(value * 24) : value * 24
  const key = Math.max(0, Math.min(23, Math.floor(pos)))
  return { key, fraction: pos - key }
}

function evaluate(binding: ShapeBinding, value: number, factors: Float64Array, time: KeyTime) {
  const { name, control, axes, keys } = binding
  const outside = value < 0 || value > 1
  const { key, fraction } = outside ? { key: 0, fraction: value } : shapeInterval(value, time)
  const left = key * 9
  const right = outside ? 24 * 9 : left + 9
  for (const axis of axes) {
    const from = keys[left + axis]!
    const distance = keys[right + axis]! - from
    if (axis < 3 || axis > 5) {
      factors[axis] =
        time === 'single' && outside
          ? Math.fround(from + Math.fround(Math.fround(distance) * fraction))
          : from + distance * fraction
      continue
    }
    if (time === 'single' && !outside) {
      // LerpAngle first stores the positive remainder, then chooses the
      // shorter arc. Collapsing the two steps loses the float rounding.
      const delta = Math.fround(distance)
      const wrapped = Math.fround(delta - 360 * Math.floor(delta / 360))
      const step = wrapped > 180 ? Math.fround(wrapped - 360) : wrapped
      factors[axis] = Math.fround(from + step * fraction)
      continue
    }
    const step = distance - 360 * Math.floor(distance / 360 + 0.5)
    // These rotations hold the endpoint outside the normal slider interval.
    const hold = outside && (control === 4 || control === 28 || control === 29)
    const turn =
      outside &&
      axis === 3 &&
      ((control === 27 && name === 'cf_a_siri') ||
        (control === 24 && /^cf_a_sk_0[15]_01$/.test(name)))
    if (time === 'single') {
      // Other tracks add these degrees before converting to a quaternion.
      // Preserve the actual endpoint even if it differs by a full turn.
      if (hold) {
        factors[axis] = fraction > 1 ? keys[right + axis]! : from
        continue
      }
      // Extrapolation unwraps toward the endpoint on the requested side.
      const arc = Math.fround(step - (turn ? 360 : 0))
      const base = fraction > 1 ? keys[right + axis]! : from
      const offset = fraction > 1 ? fraction - 1 : fraction
      factors[axis] = Math.fround(base + Math.fround(arc * offset))
    } else {
      const t = hold ? Math.max(0, Math.min(1, fraction)) : fraction
      factors[axis] = from + step * t - (turn ? 360 * (t < 0 ? t : t - 1) : 0)
    }
  }
}

/** Cache the reverse index for repeated edits. A dirty track is composed
 * from every contributing control, including the last writer on shared axes. */
export function shapeSampler(table: ShapeTable, time: KeyTime = 'continuous') {
  const factors = new Map<string, Float64Array>()
  const rows = new Map<string, ShapeBinding[]>()
  const dependencies = new Map<number, Set<string>>()
  const shared = new Set<string>()
  for (const binding of table.bindings) {
    const { name, control } = binding
    const list = rows.get(name) ?? []
    list.push(binding)
    rows.set(name, list)
    const tracks = dependencies.get(control) ?? new Set<string>()
    tracks.add(name)
    dependencies.set(control, tracks)
    if (control === 22 || control === 23) shared.add(name)
  }
  let previous: Float64Array | undefined
  let lastWidth = false
  return (values: ShapeValues, widthLast = false): ShapeFactors => {
    if (values.length !== 96 || !values.every(Number.isFinite))
      throw new Error('Invalid Maker shape vector')
    const dirty = new Set<string>()
    for (const [id, names] of dependencies) {
      if (previous?.[id] !== values[id]) for (const name of names) dirty.add(name)
    }
    if (widthLast !== lastWidth) for (const name of shared) dirty.add(name)
    for (const name of dirty) {
      const result = Float64Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1)
      const list = rows.get(name)!
      for (let i = 0; i < list.length; i++) {
        const row = list[widthLast ? list.length - 1 - i : i]!
        const value = values[row.control]!
        evaluate(row, time === 'single' ? Math.fround(value) : value, result, time)
      }
      factors.set(name, result)
    }
    previous ??= new Float64Array(96)
    previous.set(values)
    lastWidth = widthLast
    return factors
  }
}
