import type { Quaternion, Vector } from '../assets/transforms'

const f = Math.fround
const radians = f(Math.PI / 180)
const ones: Vector = [1, 1, 1]
const identity: Quaternion = [0, 0, 0, 1]

/** The guide calls Quaternion.Euler, then writes a native Transform rotation.
 * The normalization reduction pairs alternate between the X/Z and Y/W lanes. */
export function studioRouteRotation(degrees: Vector): Quaternion {
  const [a, b, c] = degrees
  const i = f((f(a) * radians) / 2),
    j = f((f(b) * radians) / 2),
    k = f((f(c) * radians) / 2)
  const sx = f(Math.sin(i)),
    sy = f(Math.sin(j)),
    sz = f(Math.sin(k))
  const cx = f(Math.cos(i)),
    cy = f(Math.cos(j)),
    cz = f(Math.cos(k))
  function term(a: number, b: number, c: number) {
    return f(f(a * b) * c)
  }
  const x = f(term(sx, cy, cz) + term(cx, sy, sz))
  const y = f(term(cx, sy, cz) - term(sx, cy, sz))
  const z = f(term(cx, cy, sz) - term(sx, sy, cz))
  const w = f(term(cx, cy, cz) + term(sx, sy, sz))
  return studioRouteQuaternion([x, y, z, w])
}

export function studioRouteQuaternion(rotation: Quaternion): Quaternion {
  const x = f(rotation[0]),
    y = f(rotation[1]),
    z = f(rotation[2]),
    w = f(rotation[3])
  const xx = f(x * x),
    yy = f(y * y),
    zz = f(z * z),
    ww = f(w * w)
  const xz = f(Math.sqrt(f(f(xx + yy) + f(zz + ww))))
  const yw = f(Math.sqrt(f(f(xx + ww) + f(yy + zz))))
  if (!xz || !yw || !Number.isFinite(xz + yw)) throw new RangeError('Invalid Studio route rotation')
  return [f(x / xz), f(y / yw), f(z / xz), f(w / yw)]
}

type Basis = readonly [Vector, Vector, Vector]

function columns([x, y, z, w]: Quaternion): Basis {
  const xx = f(2 * x * x),
    xy = f(2 * x * y),
    xz = f(2 * x * z)
  const yy = f(2 * y * y),
    yz = f(2 * y * z),
    zz = f(2 * z * z)
  const wx = f(2 * w * x),
    wy = f(2 * w * y),
    wz = f(2 * w * z)
  return [
    [f(1 - f(yy + zz)), f(xy + wz), f(xz - wy)],
    [f(xy - wz), f(1 - f(xx + zz)), f(yz + wx)],
    [f(xz + wy), f(yz - wx), f(1 - f(xx + yy))],
  ]
}

function compose([x, y, z, w]: Quaternion, [i, j, k, r]: Quaternion): Quaternion {
  function sum(a: number, b: number, c: number, d: number) {
    return f(f(a) + f(f(b) + f(f(c) + f(d))))
  }
  return [
    sum(x * r, w * i, y * k, -z * j),
    sum(y * r, w * j, z * i, -x * k),
    sum(x * j, z * r, w * k, -y * i),
    sum(-y * j, -z * k, w * r, -x * i),
  ]
}

function product(a: number, b: number, c: number, [x, y, z]: Vector) {
  return f(f(a * x) + f(f(b * y) + f(c * z)))
}

function scaled(axes: Basis, scale: Vector, parent?: Basis): Basis {
  function axis(i: 0 | 1 | 2): Vector {
    const [x, y, z] = axes[i],
      s = scale[i]
    const v: Vector = [f(x * s), f(y * s), f(z * s)]
    if (!parent) return v
    const [a, b, c] = parent
    return [
      product(a[0], b[0], c[0], v),
      product(a[1], b[1], c[1], v),
      product(a[2], b[2], c[2], v),
    ]
  }
  return [axis(0), axis(1), axis(2)]
}

// The route and each point request unit world scale. The host divides the
// existing local scale by the projected world scale on *every* late update.
function projected(rotation: Basis, world: Basis): Vector {
  function axis(i: 0 | 1 | 2) {
    const [x, y, z] = rotation[i]
    return product(x, y, z, world[i])
  }
  return [axis(0), axis(1), axis(2)]
}

function compensate(local: Vector, rotation: Basis, world: Basis): Vector {
  const [x, y, z] = projected(rotation, world)
  return [f(local[0] / x), f(local[1] / y), f(local[2] / z)]
}

/** Project the accumulated axes before applying this guide's local correction. */
export function studioRouteAxes(
  local: { readonly rotation: Quaternion; readonly scale: Vector },
  parent?: { readonly rotation: Quaternion; readonly axes: Basis },
  guide = false,
) {
  const rotation = parent ? compose(parent.rotation, local.rotation) : local.rotation
  const facing = columns(rotation)
  const basis = columns(local.rotation)
  const current = scaled(basis, local.scale, parent?.axes)
  const scale = guide ? compensate(local.scale, facing, current) : local.scale
  const axes = guide ? scaled(basis, scale, parent?.axes) : current
  return { rotation, axes, scale, projected: projected(facing, axes) }
}

export interface StudioRouteScales {
  readonly root: Vector
  readonly first: Vector
  readonly other: Vector
}

/** One chronological guide pass for an unparented route. Only the first point
 * has a rotation control, so all remaining points share the same scale history. */
export function studioRouteScales(root: Quaternion, first: Quaternion) {
  const initial = columns(root)
  const start = columns(first)
  const facing = columns(compose(root, first))
  const plain = columns(identity)
  let current: StudioRouteScales = { root: ones, first: ones, other: ones }
  return (rotation: Quaternion = first, parentRotation: Quaternion = root) => {
    const axes = parentRotation === root ? initial : columns(parentRotation)
    const prior = current
    const scale = compensate(prior.root, axes, scaled(axes, prior.root))
    const parent = scaled(axes, scale)
    const local = rotation === first ? start : columns(rotation)
    const world =
      rotation === first && parentRotation === root
        ? facing
        : columns(compose(parentRotation, rotation))
    current = {
      root: scale,
      first: compensate(prior.first, world, scaled(local, prior.first, parent)),
      other: compensate(prior.other, axes, scaled(plain, prior.other, parent)),
    }
    return prior
  }
}
