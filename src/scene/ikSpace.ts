import type { Quaternion, Vector } from '../assets/transforms'
import { add, inverse, subtract, vector } from './lookMath'
import type { MakerNode } from './makerPose'

const f = Math.fround

// Transform hierarchies accumulate from child to parent, with a different
// reduction order from the controller's quaternion and vector operators.
function compose([x, y, z, w]: Quaternion, [a, b, c, d]: Quaternion): Quaternion {
  return [
    f(f(f(f(y * c) - f(z * b)) + f(w * a)) + f(x * d)),
    f(f(f(f(z * a) - f(x * c)) + f(w * b)) + f(y * d)),
    f(f(f(f(w * c) - f(y * a)) + f(z * d)) + f(x * b)),
    f(f(f(f(w * d) - f(x * a)) - f(z * c)) - f(y * b)),
  ]
}

function turn([x, y, z, w]: Quaternion, [i, j, k]: Vector): Vector {
  const xx = f(2 * x * x),
    yy = f(2 * y * y),
    zz = f(2 * z * z)
  const xy = f(2 * x * y),
    xz = f(2 * x * z),
    yz = f(2 * y * z)
  const wx = f(2 * w * x),
    wy = f(2 * w * y),
    wz = f(2 * w * z)
  const row = (a: number, b: number, c: number, d: number) =>
    f(f(f(f(a) * i) + d) + f(f(f(b) * j) + f(f(c) * k)))
  return [
    row(-yy - zz, xy - wz, xz + wy, i),
    row(xy + wz, -xx - zz, yz - wx, j),
    row(xz - wy, yz + wx, -xx - yy, k),
  ]
}

// Inverse Transform scales use a reciprocal estimate followed by a
// single Newton step. One rounding unit in hip height affects shoulder swing.
function reciprocal(value: number) {
  const n = f(value)
  if (n === 1 || n === -1) return n
  const exponent = 2 ** Math.floor(Math.log2(Math.abs(n)))
  const midpoint = (Math.floor((Math.abs(n) / exponent) * 2048) + 0.5) / 2048
  const estimate = (Math.sign(n) * Math.round(8192 / midpoint)) / 8192 / exponent
  return f(2 * estimate - f(f(estimate * n) * estimate))
}

/** Read the current hierarchy on each access. A world-space assignment to
 * a shoulder, for example, immediately changes the following elbow read. */
export function ikSpace(nodes: readonly MakerNode[], local: Float64Array) {
  if (local.length !== 10 * nodes.length) throw new Error('Invalid Maker IK pose buffer')
  function parent(i: number) {
    const p = nodes[i]?.parent
    if (p === undefined || !Number.isInteger(p) || p < -1 || p >= i)
      throw new Error('Invalid Maker IK hierarchy')
    return p
  }
  function rotation(k: number): Quaternion {
    return [f(local[k + 3]!), f(local[k + 4]!), f(local[k + 5]!), f(local[k + 6]!)]
  }
  function translation(k: number) {
    return vector(local[k]!, local[k + 1]!, local[k + 2]!)
  }
  function worldRotation(index: number) {
    let q: Quaternion = [0, 0, 0, 1]
    for (let i = index; i !== -1; i = parent(i)) q = compose(rotation(i * 10), q)
    return q
  }
  function worldPosition(index: number) {
    let v: Vector = [0, 0, 0]
    for (let i = index; i !== -1; i = parent(i)) {
      const k = i * 10
      const scaled = vector(
        v[0] * f(local[k + 7]!),
        v[1] * f(local[k + 8]!),
        v[2] * f(local[k + 9]!),
      )
      v = add(translation(k), turn(rotation(k), scaled))
    }
    return v
  }
  function chain(index: number) {
    const ancestors: number[] = []
    for (let i = parent(index); i !== -1; i = parent(i)) ancestors.push(i * 10)
    return ancestors
  }
  function setRotation(index: number, q: Quaternion) {
    const ancestors = chain(index)
    for (let j = ancestors.length - 1; j >= 0; j--) q = compose(inverse(rotation(ancestors[j]!)), q)
    // The two pairs of SIMD lanes sum the same squares in different orders.
    const [x, y, z, w] = q
    const a = f(x * x),
      b = f(y * y),
      c = f(z * z),
      d = f(w * w)
    const even = f(Math.sqrt(f(f(a + b) + f(c + d))))
    const odd = f(Math.sqrt(f(f(a + d) + f(b + c))))
    if (!even || !odd || !Number.isFinite(even + odd)) throw new Error('Invalid Maker IK rotation')
    local.set([f(x / even), f(y / odd), f(z / even), f(w / odd)], index * 10 + 3)
  }
  function setPosition(index: number, v: Vector) {
    const ancestors = chain(index)
    for (let j = ancestors.length - 1; j >= 0; j--) {
      const k = ancestors[j]!
      const r = turn(inverse(rotation(k)), subtract(v, translation(k)))
      v = vector(
        r[0] * reciprocal(local[k + 7]!),
        r[1] * reciprocal(local[k + 8]!),
        r[2] * reciprocal(local[k + 9]!),
      )
    }
    if (!v.every(Number.isFinite)) throw new Error('Invalid Maker IK position or scale')
    local.set(v, index * 10)
  }
  return { worldRotation, worldPosition, setRotation, setPosition }
}

export type IkSpace = ReturnType<typeof ikSpace>
