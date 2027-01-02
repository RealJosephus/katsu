import type { Quaternion, Vector } from '../assets/transforms'
import type { IkSpace } from './ikSpace'
import type { MakerNode } from './makerPose'
import type { MakerParticleFrame } from './makerParticles'

const f = Math.fround
type Basis = MakerParticleFrame['bones'][number]['rows']

function basis([x, y, z, w]: Quaternion): Basis {
  const xx = f(2 * x * x),
    yy = f(2 * y * y),
    zz = f(2 * z * z)
  const xy = f(2 * x * y),
    yz = f(2 * y * z),
    xz = f(2 * x * z)
  const wx = f(2 * w * x),
    wy = f(2 * w * y),
    wz = f(2 * w * z)
  return [
    [f(1 - f(yy + zz)), f(xy - wz), f(xz + wy)],
    [f(xy + wz), f(1 - f(xx + zz)), f(yz - wx)],
    [f(xz - wy), f(yz + wx), f(1 - f(xx + yy))],
  ]
}

function product(a: number, b: number, c: number, x: number, y: number, z: number) {
  return f(f(a * x) + f(f(b * y) + f(c * z)))
}

function multiply(left: Basis, right: Basis): Basis {
  function row([a, b, c]: Vector): Vector {
    const col = (j: 0 | 1 | 2) => product(a, b, c, right[0][j], right[1][j], right[2][j])
    return [col(0), col(1), col(2)]
  }
  return [row(left[0]), row(left[1]), row(left[2])]
}

/** The native matrix getter composes scaled axes from the child upwards.
 * Parent-first palette matrices produce different particle targets. */
export function makerParticleSpace(
  nodes: readonly MakerNode[],
  local: Float64Array,
  space: IkSpace,
) {
  function axes(i: number): Basis {
    const k = 10 * i
    const rows = basis([f(local[k + 3]!), f(local[k + 4]!), f(local[k + 5]!), f(local[k + 6]!)])
    function scaled([x, y, z]: Vector): Vector {
      return [f(x * f(local[k + 7]!)), f(y * f(local[k + 8]!)), f(z * f(local[k + 9]!))]
    }
    return [scaled(rows[0]), scaled(rows[1]), scaled(rows[2])]
  }
  function world(i: number) {
    let rows = axes(i)
    for (let parent = nodes[i]!.parent; parent !== -1; parent = nodes[parent]!.parent) {
      if (parent < 0 || parent >= i) throw new Error('Invalid Maker particle hierarchy')
      rows = multiply(axes(parent), rows)
      i = parent
    }
    return rows
  }
  function bone(i: number) {
    return { position: space.worldPosition(i), rows: world(i) }
  }
  function scale(i: number) {
    const axes = world(i),
      orientation = basis(space.worldRotation(i))
    return Math.abs(
      product(
        orientation[0][0],
        orientation[1][0],
        orientation[2][0],
        axes[0][0],
        axes[1][0],
        axes[2][0],
      ),
    )
  }
  return { bone, scale }
}
