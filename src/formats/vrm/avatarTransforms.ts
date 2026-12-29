import type { Quaternion, Vector } from '../../assets/transforms'
import { check, type RecordValue } from '../glb'

export interface AvatarTransform {
  readonly position: Vector
  /** glTF local rotation in xyzw order. */
  readonly rotation: Quaternion
  readonly scale: Vector
}

function numbers(value: unknown, length: number, path: string): number[] {
  check(
    Array.isArray(value) && value.length === length,
    'Expected ' + length + ' values at ' + path,
  )
  for (const x of value)
    check(typeof x === 'number' && Number.isFinite(Math.fround(x)), 'Invalid component at ' + path)
  return value
}

function vector(value: unknown, fallback: Vector, path: string): Vector {
  if (value === undefined) return fallback
  const v = numbers(value, 3, path)
  return [v[0]!, v[1]!, v[2]!]
}

function rotation(value: unknown, path: string): Quaternion {
  if (value === undefined) return [0, 0, 0, 1]
  const q = numbers(value, 4, path)
  check(Math.abs(Math.hypot(...q) - 1) <= 1e-5, 'Expected a unit quaternion at ' + path)
  return [q[0]!, q[1]!, q[2]!, q[3]!]
}

function decompose(m: number[], path: string): AvatarTransform {
  check(m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1, 'Non-affine matrix at ' + path)
  let sx = Math.hypot(m[0]!, m[1]!, m[2]!)
  const sy = Math.hypot(m[4]!, m[5]!, m[6]!)
  const sz = Math.hypot(m[8]!, m[9]!, m[10]!)
  check(
    [sx, sy, sz].every((s) => Math.fround(s) > 0 && Number.isFinite(Math.fround(s))),
    'Invalid matrix scale at ' + path,
  )
  const xy = m[4]! / sy,
    yy = m[5]! / sy,
    zy = m[6]! / sy
  const xz = m[8]! / sz,
    yz = m[9]! / sz,
    zz = m[10]! / sz
  // A reflection is ambiguous in a matrix. Put its sign on the first scale.
  const det =
    m[0]! * (yy * zz - zy * yz) + m[1]! * (zy * xz - xy * zz) + m[2]! * (xy * yz - yy * xz)
  if (det < 0) sx = -sx
  const xx = m[0]! / sx,
    yx = m[1]! / sx,
    zx = m[2]! / sx
  check(
    Math.abs(det / sx - 1) <= 1e-5 &&
      Math.abs(xx * xy + yx * yy + zx * zy) <= 1e-5 &&
      Math.abs(xx * xz + yx * yz + zx * zz) <= 1e-5 &&
      Math.abs(xy * xz + yy * yz + zy * zz) <= 1e-5,
    'Matrix contains shear at ' + path,
  )

  // Choose a well-conditioned quaternion component, including at a half turn.
  let q: Quaternion
  const trace = xx + yy + zz
  if (trace > 0) q = [zy - yz, xz - zx, yx - xy, 1 + trace]
  else if (xx >= yy && xx >= zz) q = [1 + xx - yy - zz, xy + yx, xz + zx, zy - yz]
  else if (yy >= zz) q = [xy + yx, 1 + yy - xx - zz, yz + zy, xz - zx]
  else q = [xz + zx, yz + zy, 1 + zz - xx - yy, yx - xy]
  const n = Math.hypot(...q)
  return {
    position: [m[12]!, m[13]!, m[14]!],
    rotation: [q[0] / n, q[1] / n, q[2] / n, q[3] / n],
    scale: [sx, sy, sz],
  }
}

export function avatarTransform(node: RecordValue, path: string): AvatarTransform {
  if (node.matrix !== undefined) {
    check(
      node.translation === undefined && node.rotation === undefined && node.scale === undefined,
      'Mixed matrix and TRS at ' + path,
    )
    return decompose(numbers(node.matrix, 16, path + '.matrix'), path)
  }
  return {
    position: vector(node.translation, [0, 0, 0], path + '.translation'),
    rotation: rotation(node.rotation, path + '.rotation'),
    scale: vector(node.scale, [1, 1, 1], path + '.scale'),
  }
}
