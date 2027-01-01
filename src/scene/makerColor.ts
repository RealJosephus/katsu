const f = Math.fround
/** The original color conversion rounds both the offset and the
 * normalized base before exponentiation. This affects RGBA8 ties. */
export function linearMakerChannel(value: number) {
  const x = f(value)
  if (x <= f(0.04045)) return f(x / f(12.92))
  if (x >= 1) return f(x ** f(2.2))
  const base = f(f(x + f(0.055)) / f(1.055))
  return f(base ** f(2.4))
}
