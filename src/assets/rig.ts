import { jointPalette, type TransformNode, type Quaternion, type Vector } from './transforms'
import { assertOrigin, type ByteSource, type Origin } from '../io/source'
import { rigFields, type SavedSkinBounds } from './rigFields'
import { locateObject, type SerializedFile, type SerializedObject } from './serialized'

export interface RigNode extends TransformNode {
  readonly gameObjectId: bigint
  /** Original links can also include siblings outside the selected renderer's ancestor closure. */
  readonly children: readonly bigint[]
}

export interface UnityHierarchy {
  readonly origin: Origin
  readonly roots: readonly bigint[]
  /** Preorder with the original child order, including nodes with no skin weights. */
  readonly nodes: ReadonlyMap<bigint, RigNode>
}

export interface PrefabNode extends RigNode {
  readonly activeSelf: boolean
  readonly activeInHierarchy: boolean
  readonly layer: number
  /** Component order and null references belong to the owning GameObject. */
  readonly components: readonly (SerializedObject | null)[]
}

export interface PrefabHierarchy extends UnityHierarchy {
  readonly nodes: ReadonlyMap<bigint, PrefabNode>
}

export interface UnityRig<Material = bigint | null> {
  readonly origin: Origin
  readonly rendererId: bigint
  readonly meshId: bigint
  readonly gameObjectId: bigint
  readonly transformId: bigint
  readonly rootBone: bigint | null
  readonly materials: readonly Material[]
  readonly blendShapeWeights: Float32Array
  /** Unity keeps the casting mode and reception flag on the renderer. */
  readonly shadows?: { readonly casting: number; readonly receive: boolean }
  /** File state before assignment. Mesh bounds and the live renderer's
   * pose-dependent local bounds are separate quantities. */
  readonly savedBounds: SavedSkinBounds | null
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

function evaluate<M>(
  rig: Omit<UnityRig<M>, 'world' | 'rendererWorld'>,
  matrices: Map<bigint, Float64Array>,
): UnityRig<M> {
  const world = jointPalette(rig.nodes, rig.bones, matrices)
  const renderer = matrices.get(rig.transformId)
  if (!renderer) throw new Error('Missing renderer Transform ' + rig.transformId)
  return { ...rig, world, rendererWorld: new Float32Array(renderer) }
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
  readonly components: readonly (bigint | null)[]
  readonly activeSelf: boolean | undefined
  readonly layer: number | undefined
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
    const components = record.pointers('m_Component', 'Component')
    const seen = new Set<bigint>()
    let transform: bigint | null = null
    for (const component of components) {
      if (component === null) continue
      if (seen.has(component)) throw new Error('Duplicate component at GameObject ' + id)
      seen.add(component)
      if (file.objects.get(component)!.classId === 4) {
        if (transform !== null) throw new Error('Multiple Transforms on GameObject ' + id)
        transform = component
      }
    }
    return cache(objects, id, {
      name: record.name(),
      components,
      activeSelf: record.has('m_IsActive') ? record.flag('m_IsActive') : undefined,
      layer: record.has('m_Layer') ? record.layer() : undefined,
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
  /** Resolve the ancestor closure of control points without loading unrelated subtrees. */
  async function ancestors(targets: readonly (bigint | null)[], signal?: AbortSignal) {
    signal?.throwIfAborted()
    check()
    const nodes = new Map<bigint, RigNode>()
    let visited = 0
    for (const target of targets) {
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
    check()
    signal?.throwIfAborted()
    return nodes
  }

  type Fields = Awaited<ReturnType<typeof fields>>
  async function readSkin<M>(
    rendererId: bigint,
    links: (renderer: Fields) => readonly M[],
    signal?: AbortSignal,
  ) {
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
    const materials = links(renderer)
    const shadows = renderer.shadows()
    const blendShapeWeights = renderer.weights()
    const owner = await gameObject(gameObjectId, signal)
    if (!owner.components.includes(rendererId))
      throw new Error('Renderer missing from GameObject ' + gameObjectId)
    const transformId = owner.transform
    const nodes = await ancestors([transformId, rootBone, ...bones], signal)
    if (nodes.get(transformId)!.gameObjectId !== gameObjectId)
      throw new Error('Mismatched renderer Transform at GameObject ' + gameObjectId)
    check()
    signal?.throwIfAborted()
    const rig = evaluate(
      {
        origin,
        rendererId,
        meshId,
        gameObjectId,
        transformId,
        rootBone,
        bones,
        materials,
        ...(shadows && { shadows }),
        blendShapeWeights,
        savedBounds: renderer.savedBounds(),
        nodes,
      },
      matrices,
    )
    return { rig, enabled: renderer.flag('m_Enabled') }
  }
  function skinned(rendererId: bigint, signal?: AbortSignal) {
    return readSkin(rendererId, (f) => f.pointers('m_Materials', 'Material'), signal)
  }
  function linkedSkin(rendererId: bigint, signal?: AbortSignal) {
    return readSkin(rendererId, (f) => f.materialLinks(), signal)
  }
  async function read(rendererId: bigint, signal?: AbortSignal): Promise<UnityRig> {
    return (await skinned(rendererId, signal)).rig
  }

  async function rigid(rendererId: bigint, signal?: AbortSignal) {
    signal?.throwIfAborted()
    check()
    const renderer = await fields(rendererId, 'MeshRenderer', signal)
    const gameObjectId = required(
      renderer.pointer('m_GameObject', 'GameObject'),
      'GameObject',
      rendererId,
    )
    const owner = await gameObject(gameObjectId, signal)
    if (!owner.components.includes(rendererId))
      throw new Error('Renderer missing from GameObject ' + gameObjectId)
    const filters = owner.components.filter(
      (id): id is bigint => id !== null && file.objects.get(id)!.classId === 33,
    )
    if (filters.length !== 1)
      throw new Error('Expected one MeshFilter on GameObject ' + gameObjectId)
    const filterId = filters[0]!
    const filter = await fields(filterId, 'MeshFilter', signal)
    if (filter.pointer('m_GameObject', 'GameObject') !== gameObjectId)
      throw new Error('Mismatched MeshFilter owner ' + filterId)
    if (
      renderer.has('m_AdditionalVertexStreams') &&
      renderer.pointer('m_AdditionalVertexStreams', 'Mesh') !== null
    )
      throw new Error('Unsupported additional vertex streams on renderer ' + rendererId)
    const meshId = required(filter.pointer('m_Mesh', 'Mesh'), 'Mesh', filterId)
    const materials = renderer.pointers('m_Materials', 'Material')
    const transformId = owner.transform
    const nodes = await ancestors([transformId], signal)
    if (nodes.get(transformId)!.gameObjectId !== gameObjectId)
      throw new Error('Mismatched renderer Transform at GameObject ' + gameObjectId)
    const rendererWorld = jointPalette(nodes, [transformId], matrices)
    return {
      enabled: renderer.flag('m_Enabled'),
      rig: {
        origin,
        rendererId,
        gameObjectId,
        meshId,
        transformId,
        filterId,
        materials,
        nodes,
        rendererWorld,
      },
    }
  }

  /** Walk only one exported root. Never acquire siblings by scanning the
   * whole serialized file, which can contain many unrelated prefabs. */
  async function prefab(gameObjectId: bigint, signal?: AbortSignal): Promise<PrefabHierarchy> {
    signal?.throwIfAborted()
    check()
    const root = await gameObject(gameObjectId, signal)
    const stack: { id: bigint; parent: bigint | null }[] = [{ id: root.transform, parent: null }]
    const nodes = new Map<bigint, PrefabNode>()
    const claimed = new Set<bigint>()
    let count = 0
    while (stack.length) {
      if (signal && nodes.size && nodes.size % 256 === 0)
        await new Promise<void>((resume) => setTimeout(resume, 0))
      signal?.throwIfAborted()
      const { id, parent } = stack.pop()!
      if (nodes.has(id)) throw new Error('Repeated prefab Transform ' + id)
      const node = await transform(id, signal)
      if (node.parent !== parent || (parent === null && node.gameObjectId !== gameObjectId))
        throw new Error('Mismatched prefab parent or root at Transform ' + id)
      const owner = objects.get(node.gameObjectId)!
      const { activeSelf, layer } = owner
      if (activeSelf === undefined || layer === undefined)
        throw new Error('Missing GameObject state at Transform ' + id)
      const activeInHierarchy =
        activeSelf && (parent === null || nodes.get(parent)!.activeInHierarchy)
      count += owner.components.length
      if (count > 262144) throw new RangeError('Too many prefab components')
      const components = owner.components.map((component) => {
        if (component === null) return null
        if (claimed.has(component)) throw new Error('Shared prefab component ' + component)
        claimed.add(component)
        return file.objects.get(component)!
      })
      nodes.set(
        id,
        Object.freeze({
          ...node,
          activeSelf,
          activeInHierarchy,
          layer,
          components: Object.freeze(components),
        }),
      )
      for (let i = node.children.length - 1; i >= 0; i--)
        stack.push({ id: node.children[i]!, parent: id })
    }
    check()
    signal?.throwIfAborted()
    return { origin, roots: Object.freeze([root.transform]), nodes }
  }

  /** Read every Transform in a prefab file, including control objects outside renderer chains. */
  async function hierarchy(signal?: AbortSignal): Promise<UnityHierarchy> {
    signal?.throwIfAborted()
    check()
    const roots: bigint[] = []
    let count = 0
    for (const { classId, pathId } of file.objects.values()) {
      if (classId !== 4) continue
      if (signal && ++count % 256 === 0) await new Promise<void>((resume) => setTimeout(resume, 0))
      signal?.throwIfAborted()
      const node = await transform(pathId, signal)
      if (node.parent === null) roots.push(pathId)
    }
    const nodes = new Map<bigint, RigNode>()
    const stack = roots.toReversed()
    while (stack.length) {
      const id = stack.pop()!
      const node = transforms.get(id)!
      if (nodes.has(id)) throw new Error('Repeated Transform in hierarchy ' + id)
      nodes.set(id, node)
      for (let i = node.children.length - 1; i >= 0; i--) {
        const child = node.children[i]!
        if (transforms.get(child)?.parent !== id)
          throw new Error('Mismatched parent at Transform ' + child)
        stack.push(child)
      }
    }
    if (nodes.size !== transforms.size) {
      for (const { id, parent } of transforms.values()) {
        if (parent !== null && !children.get(parent)?.has(id))
          throw new Error('Parent does not list Transform ' + id + ' as a child')
      }
      throw new Error('Transform parent cycle in hierarchy')
    }
    check()
    signal?.throwIfAborted()
    return { origin, roots: Object.freeze(roots), nodes }
  }
  return { read, hierarchy, ancestors, prefab, skinned, linkedSkin, rigid }
}

export async function readRig(
  source: ByteSource,
  file: SerializedFile,
  rendererId: bigint,
  signal?: AbortSignal,
): Promise<UnityRig> {
  return createRigReader(source, file).read(rendererId, signal)
}
