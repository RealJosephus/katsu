/** Keep the intermediate product until the player's Lerp returns the
 * interpolated float. Rounding the slope changes face paint placement. */
export function makerLerp(from: number, to: number, amount: number) {
  const f = Math.fround
  if (!Number.isFinite(f(amount))) throw new RangeError('Invalid Maker interpolation')
  return f(f(from) + (f(to) - f(from)) * Math.min(1, Math.max(0, f(amount))))
}

/** The positive remainder is stored as a float before choosing the shorter arc.
 * The 180-degree tie stays positive. Callers supply a normalized fraction. */
export function makerLerpAngle(from: number, to: number, fraction: number) {
  const delta = Math.fround(to - from)
  const wrapped = Math.fround(delta - 360 * Math.floor(delta / 360))
  const step = wrapped > 180 ? Math.fround(wrapped - 360) : wrapped
  return Math.fround(from + step * fraction)
}
