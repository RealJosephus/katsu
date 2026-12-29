import { assertOrigin, type ByteSource, type Origin } from '../io/source'
import { rigFields } from './rigFields'
import { locateObject, type SerializedFile } from './serialized'

type Vector = readonly [number, number, number]
type Quaternion = readonly [number, number, number, number]

export interface RigNode {
  readonly id: bigint
  readonly gameObjectId: bigint
  readonly name: string
  readonly parent: bigint | null
  /** Original links can also include siblings outside the selected renderer's ancestor closure. */
  readonly children: readonly bigint[]
  readonly position: Vector
  /** Local quaternion in Unity x, y, z, w order. */
  readonly rotation: Quaternion
  readonly scale: Vector
}

export interface UnityRig {
  readonly origin: Origin
  readonly rendererId: bigint
  readonly meshId: bigint
  readonly gameObjectId: bigint
  readonly transformId: bigint
  readonly rootBone: bigint | null
  readonly materials: readonly (bigint | null)[]
  readonly blendShapeWeights: Float32Array
  /** Original slots, including duplicate Transform references and explicit nulls. */
  readonly bones: readonly (bigint | null)[]
  /** Ancestors precede their children. PathIDs are local to origin. */
  readonly nodes: ReadonlyMap<bigint, RigNode>
  /** One column-major matrix per slot. Null slots remain zero and cannot carry weights. */
  readonly world: Float32Array
  readonly rendererWorld: Float32Array
}

function rotation(values: ArrayLike<number>, id: bigint): Quaternion {
  const x = values[0]!,
    y = values[1]!,
    z = values[2]!,
    w = values[3]!
  if (
    values.length !== 4 ||
    ![x, y, z, w].every(Number.isFinite) ||
    Math.abs(Math.hypot(x, y, z, w) - 1) > 1e-4
  )
    throw new Error('Invalid local quaternion for Transform ' + id)
  return Object.freeze([x, y, z, w])
}

/** T * R * S in the original Unity axes. Preserve signed scales and parent shear. */
function matrix(node: RigNode, parent?: Float64Array) {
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

function evaluate(
  rig: Omit<UnityRig, 'world' | 'rendererWorld'>,
  matrices: Map<bigint, Float64Array>,
): UnityRig {
  function get(id: bigint) {
    const world = matrices.get(id)
    if (!world) throw new Error('Missing ancestor or unordered Transform ' + id)
    return world
  }
  for (const node of rig.nodes.values()) {
    if (!matrices.has(node.id))
      matrices.set(node.id, matrix(node, node.parent === null ? undefined : get(node.parent)))
  }
  const world = new Float32Array(rig.bones.length * 16)
  rig.bones.forEach((id, i) => {
    if (id !== null) world.set(get(id), i * 16)
  })
  return { ...rig, world, rendererWorld: new Float32Array(get(rig.transformId)) }
}

/** Replace absolute local rotations by Transform PathID without modifying the source pose. */
export function poseRig(
  rig: UnityRig,
  rotations: ReadonlyMap<bigint, ArrayLike<number>>,
): UnityRig {
  const nodes = new Map(rig.nodes)
  for (const [id, values] of rotations) {
    const node = nodes.get(id)
    if (!node) throw new Error('Unknown rotation target Transform ' + id)
    nodes.set(id, Object.freeze({ ...node, rotation: rotation(values, id) }))
  }
  return evaluate({ ...rig, nodes }, new Map())
}

function required(id: bigint | null, label: string, owner: bigint) {
  if (id === null) throw new Error('Null ' + label + ' at PathID ' + owner)
  return id
}

interface GameObject {
  readonly name: string
  readonly transform: bigint
  readonly components: ReadonlySet<bigint>
}

/** Cache completed, immutable records within one serialized file only. */
export function createRigReader(source: ByteSource, file: SerializedFile) {
  const { token, version, size } = source
  const origin = Object.freeze({ token, version, size })
  const fields = rigFields(source, file)
  const objects = new Map<bigint, GameObject>()
  const transforms = new Map<bigint, RigNode>()
  const children = new Map<bigint, ReadonlySet<bigint>>()
  const matrices = new Map<bigint, Float64Array>()
  let bytes = 0

  function check() {
    assertOrigin(source, origin)
    assertOrigin(origin, file.metadata)
    assertOrigin(origin, file.data)
    if (file.formatVersion !== 17 || !file.hasTypeTree)
      throw new Error('Expected an embedded v17 rig type tree')
  }
  function cache<T>(store: Map<bigint, T>, id: bigint, value: T) {
    const prior = store.get(id)
    if (prior) return prior
    const length = locateObject(file, id).length
    if (store.size >= 65536 || bytes + length > 64 * 1024 * 1024)
      throw new Error('Rig hierarchy exceeds the cache budget')
    bytes += length
    store.set(id, value)
    return value
  }
  async function gameObject(id: bigint, signal?: AbortSignal): Promise<GameObject> {
    const known = objects.get(id)
    if (known) return known
    const record = await fields(id, 'GameObject', signal)
    const components = new Set<bigint>()
    let transform: bigint | null = null
    for (const component of record.pointers('m_Component', 'Component')) {
      if (component === null) continue
      if (components.has(component)) throw new Error('Duplicate component at GameObject ' + id)
      components.add(component)
      if (file.objects.get(component)!.classId === 4) {
        if (transform !== null) throw new Error('Multiple Transforms on GameObject ' + id)
        transform = component
      }
    }
    return cache(objects, id, {
      name: record.name(),
      components,
      transform: required(transform, 'Transform', id),
    })
  }
  async function transform(id: bigint, signal?: AbortSignal): Promise<RigNode> {
    const known = transforms.get(id)
    if (known) return known
    const record = await fields(id, 'Transform', signal)
    const gameObjectId = required(record.pointer('m_GameObject', 'GameObject'), 'GameObject', id)
    const owner = await gameObject(gameObjectId, signal)
    if (owner.transform !== id) throw new Error('Mismatched GameObject for Transform ' + id)
    const links = record
      .pointers('m_Children', 'Transform')
      .map((child) => required(child, 'child', id))
    const unique = new Set(links)
    if (unique.size !== links.length) throw new Error('Duplicate child at Transform ' + id)
    const node = Object.freeze({
      id,
      gameObjectId,
      name: owner.name,
      parent: record.pointer('m_Father', 'Transform'),
      children: Object.freeze(links),
      position: record.tuple('m_LocalPosition', 'Vector3f') as Vector,
      rotation: rotation(record.tuple('m_LocalRotation', 'Quaternionf'), id),
      scale: record.tuple('m_LocalScale', 'Vector3f') as Vector,
    })
    const saved = cache(transforms, id, node)
    children.set(id, unique)
    return saved
  }
  async function read(rendererId: bigint, signal?: AbortSignal): Promise<UnityRig> {
    signal?.throwIfAborted()
    check()
    const renderer = await fields(rendererId, 'SkinnedMeshRenderer', signal)
    const gameObjectId = required(
      renderer.pointer('m_GameObject', 'GameObject'),
      'GameObject',
      rendererId,
    )
    const meshId = required(renderer.pointer('m_Mesh', 'Mesh'), 'Mesh', rendererId)
    const rootBone = renderer.pointer('m_RootBone', 'Transform')
    const bones = renderer.pointers('m_Bones', 'Transform')
    const materials = renderer.pointers('m_Materials', 'Material')
    const blendShapeWeights = renderer.weights()
    const owner = await gameObject(gameObjectId, signal)
    if (!owner.components.has(rendererId))
      throw new Error('Renderer missing from GameObject ' + gameObjectId)
    const transformId = owner.transform
    const nodes = new Map<bigint, RigNode>()
    let visited = 0
    for (const target of [transformId, rootBone, ...bones]) {
      if (target === null || nodes.has(target)) continue
      const chain = new Map<bigint, RigNode>()
      let next: bigint | null = target
      while (next !== null && !nodes.has(next)) {
        // A memory-backed source can resolve the entire chain in microtasks.
        if (signal && ++visited % 256 === 0)
          await new Promise<void>((resume) => setTimeout(resume, 0))
        signal?.throwIfAborted()
        if (chain.has(next)) throw new Error('Transform parent cycle at PathID ' + next)
        const node: RigNode = await transform(next, signal)
        chain.set(next, node)
        next = node.parent
      }
      for (const node of Array.from(chain.values()).reverse()) {
        if (node.parent !== null && !children.get(node.parent)?.has(node.id))
          throw new Error('Parent does not list Transform ' + node.id + ' as a child')
        nodes.set(node.id, node)
      }
    }
    if (nodes.get(transformId)!.gameObjectId !== gameObjectId)
      throw new Error('Mismatched renderer Transform at GameObject ' + gameObjectId)
    check()
    signal?.throwIfAborted()
    return evaluate(
      {
        origin,
        rendererId,
        meshId,
        gameObjectId,
        transformId,
        rootBone,
        bones,
        materials,
        blendShapeWeights,
        nodes,
      },
      matrices,
    )
  }
  return { read }
}

export async function readRig(
  source: ByteSource,
  file: SerializedFile,
  rendererId: bigint,
  signal?: AbortSignal,
): Promise<UnityRig> {
  return createRigReader(source, file).read(rendererId, signal)
}
