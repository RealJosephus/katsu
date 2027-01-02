const f = Math.fround

// Model the reference CPU's packed reciprocal without a platform-specific
// instruction. The top 12 fraction bits select a piecewise linear estimate.
// Each of 16 regions has separate fixed-point rounding biases for the
// midpoint (1/32) and the slope correction (1/64), in units of 2^-13.
function reciprocalEstimates() {
  const biases = [
    [32, -49],
    [14, -12],
    [0, 17],
    [-2, 20],
    [-1, 18],
    [-7, 29],
    [-6, 28],
    [-1, 9],
    [15, -18],
    [0, 13],
    [-12, 29],
    [3, 0],
    [15, -24],
    [13, -19],
    [-4, 17],
    [-2, 15],
  ] as const
  const table = new Float32Array(4096)
  for (let i = 0; i < table.length; i++) {
    const region = i >> 8
    const [baseBias, slopeBias] = biases[region]!
    const midpoint = 1 + ((i >> 4) + 0.5) / 256
    const base = (Math.round((8192 * 32) / midpoint) + baseBias) / 32
    const floor = Math.floor(base)
    const rounded = base - floor === 0.5 ? floor + (floor & 1) : Math.round(base)
    const center = 1 + (region + 0.5) / 16
    const correction = (15 - 2 * (i & 15)) / (center * center)
    table[i] = (rounded + Math.round(correction + slopeBias / 64)) / 8192
  }
  return table
}

const estimates = reciprocalEstimates()

/** Inverse Transform scales use two single-precision Newton steps. The
 * first is biased by two units in the last place at 2. A single rounding
 * difference in a parent can change a descendant's particle rest offset. */
export function inverseScale(value: number) {
  const n = f(value)
  const magnitude = Math.abs(n)
  if (magnitude < f(1e-9)) return 1
  if (magnitude === 1) return n
  const exponent = 2 ** Math.floor(Math.log2(magnitude))
  const index = Math.floor((magnitude / exponent - 1) * 4096)
  const initial = (Math.sign(n) * estimates[index]!) / exponent
  const refined = f(initial * f(2 + 2 ** -21 - f(initial * n)))
  return f(refined * f(2 - f(refined * n)))
}
