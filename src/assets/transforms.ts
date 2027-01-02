export type Vector = readonly [number, number, number]
export type Quaternion = readonly [number, number, number, number]

export function multiplyRotation([x, y, z, w]: Quaternion, [i, j, k, r]: Quaternion): Quaternion {
  return [
    w * i + x * r + y * k - z * j,
    w * j - x * k + y * r + z * i,
    w * k + x * j - y * i + z * r,
    w * r - x * i - y * j - z * k,
  ]
}

/** Binary32 normalization at the native Transform boundary. */
export function transformRotation([x, y, z, w]: Quaternion): Quaternion {
  // The two pairs of SIMD lanes sum the same squares in different orders.
  const f = Math.fround
  const a = f(x * x),
    b = f(y * y),
    c = f(z * z),
    d = f(w * w)
  const even = f(Math.sqrt(f(f(a + b) + f(c + d))))
  const odd = f(Math.sqrt(f(f(a + d) + f(b + c))))
  if (!even || !odd || !Number.isFinite(even + odd)) throw new Error('Invalid Transform rotation')
  return [f(x / even), f(y / odd), f(z / even), f(w / odd)]
}

export interface TransformNode {
  readonly id: bigint
  readonly name: string
  readonly parent: bigint | null
  readonly position: Vector
  readonly rotation: Quaternion
  readonly scale: Vector
}

/** T * R * S in the original local axes. Preserve signed scales and parent shear. */
export function transformMatrix(
  node: Pick<TransformNode, 'position' | 'rotation' | 'scale'> & { readonly id: string | bigint },
  parent?: Float64Array,
) {
  const [x, y, z, w] = node.rotation
  const [sx, sy, sz] = node.scale
  const [px, py, pz] = node.position
  const result = Float64Array.of(
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    px,
    py,
    pz,
    1,
  )
  if (parent) {
    for (let i = 0; i < 16; i += 4) {
      const a = result[i]!,
        b = result[i + 1]!,
        c = result[i + 2]!,
        d = result[i + 3]!
      for (let row = 0; row < 3; row++)
        result[i + row] =
          parent[row]! * a + parent[row + 4]! * b + parent[row + 8]! * c + parent[row + 12]! * d
    }
  }
  if (!result.every((v) => Number.isFinite(Math.fround(v))))
    throw new Error('World matrix overflow at Transform ' + node.id)
  return result
}

/** A cache is scoped to one scene and one pose revision. Parents come first. */
export function jointPalette(
  nodes: ReadonlyMap<bigint, TransformNode>,
  bones: readonly (bigint | null)[],
  matrices: Map<bigint, Float64Array>,
  transform?: (node: TransformNode) => TransformNode,
) {
  function get(id: bigint) {
    const world = matrices.get(id)
    if (!world) throw new Error('Missing ancestor or unordered Transform ' + id)
    return world
  }
  for (const node of nodes.values()) {
    if (matrices.has(node.id)) continue
    const local = transform ? transform(node) : node
    matrices.set(
      node.id,
      transformMatrix(local, node.parent === null ? undefined : get(node.parent)),
    )
  }
  const world = new Float32Array(bones.length * 16)
  bones.forEach((id, i) => {
    if (id !== null) world.set(get(id), i * 16)
  })
  return world
}
