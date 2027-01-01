/** Keep the intermediate product until the player's Lerp returns the
 * interpolated float. Rounding the slope changes face paint placement. */
export function makerLerp(from: number, to: number, amount: number) {
  const f = Math.fround
  if (!Number.isFinite(f(amount))) throw new RangeError('Invalid Maker interpolation')
  return f(f(from) + (f(to) - f(from)) * Math.min(1, Math.max(0, f(amount))))
}
