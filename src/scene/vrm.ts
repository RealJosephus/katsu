import { jointPalette, type TransformNode } from '../assets/transforms'
import { check, parseGlb, table, uint, type RecordValue } from '../formats/glb'
import { readAvatar, type Avatar, type AvatarNode } from '../formats/vrm/avatar'
import { createAccessors } from '../formats/vrm/accessors'
import { floats, readPrimitive, targetCount } from '../formats/vrm/primitive'
import type { GeometryPart } from './geometry'

export interface VrmPart extends GeometryPart {
  readonly primitive: number
  readonly skin: number | null
}

export interface VrmScene {
  readonly avatar: Avatar
  readonly parts: readonly VrmPart[]
}

function identity(count: number) {
  const values = new Float32Array(count * 16)
  for (let i = 0; i < values.length; i += 16) {
    values[i] = values[i + 5] = values[i + 10] = values[i + 15] = 1
  }
  return values
}

function bind(
  avatar: Avatar,
  node: AvatarNode,
  skins: readonly RecordValue[],
  read: ReturnType<typeof createAccessors>['read'],
  matrices: Map<bigint, Float64Array>,
  remaining: { nodes: number },
) {
  const skin = node.skin === null ? undefined : skins[node.skin]
  check(node.skin === null || skin, 'Missing skin ' + node.skin)
  const ids = skin ? skin.joints : [node.id]
  check(
    Array.isArray(ids) && ids.length && ids.length <= remaining.nodes,
    'Invalid or excessive skin joints',
  )
  remaining.nodes -= ids.length
  const bones = ids.map((id) => BigInt(uint(id, 'skin joint')))
  check(new Set(bones).size === bones.length, 'Duplicate skin joint')
  const skeleton = skin?.skeleton === undefined ? undefined : uint(skin.skeleton, 'skin.skeleton')
  const nodes = new Map<bigint, TransformNode>()
  let root: number | undefined
  // Only the joints and their ancestors affect skinned vertices. A mesh node
  // outside this closure does not supply another transform to the skin.
  const inside = new Set<number>()
  for (const id of bones) {
    const chain: AvatarNode[] = []
    let current: number | null = Number(id)
    while (current !== null && !nodes.has(BigInt(current))) {
      const n = avatar.nodes.get(current)
      check(n, 'Joint ' + current + ' is outside the active scene')
      check(--remaining.nodes >= 0, 'Joint hierarchy exceeds the inspection budget')
      chain.push(n)
      current = n.parent
    }
    for (const n of chain.reverse()) {
      if (n.parent === null) {
        check(root === undefined || root === n.id, 'Joints have no common ancestor')
        root = n.id
      }
      if (skeleton === n.id || (n.parent !== null && inside.has(n.parent))) inside.add(n.id)
      nodes.set(BigInt(n.id), {
        id: BigInt(n.id),
        name: n.name,
        parent: n.parent === null ? null : BigInt(n.parent),
        position: n.position,
        rotation: n.rotation,
        scale: n.scale,
      })
    }
    check(skeleton === undefined || inside.has(Number(id)), 'Invalid skeleton root for joint ' + id)
  }
  const inverseBind =
    skin?.inverseBindMatrices === undefined
      ? identity(bones.length)
      : floats(read, skin.inverseBindMatrices, 'MAT4', 'inverse bind matrix')
  check(inverseBind.length >= bones.length * 16, 'Missing inverse bind matrices')
  for (let i = 0; i < bones.length * 16; i += 16)
    check(
      inverseBind[i + 3] === 0 &&
        inverseBind[i + 7] === 0 &&
        inverseBind[i + 11] === 0 &&
        inverseBind[i + 15] === 1,
      'Invalid affine inverse bind matrix at joint ' + i / 16,
    )
  return { bones, nodes, world: jointPalette(nodes, bones, matrices), inverseBind }
}

function labels(mesh: RecordValue, primitive: RecordValue, count: number) {
  const extras = mesh.extras ?? primitive.extras
  const names =
    extras && typeof extras === 'object' && 'targetNames' in extras ? extras.targetNames : undefined
  if (names !== undefined) {
    check(
      Array.isArray(names) && names.length === count && names.every((n) => typeof n === 'string'),
      'Invalid target names',
    )
    return names as string[]
  }
  return Array.from({ length: count }, (_, i) => 'Target ' + i)
}

function initialWeights(source: unknown, length: number, label: string) {
  if (source === undefined) return new Float32Array(length)
  check(
    Array.isArray(source) &&
      source.length === length &&
      source.every((v) => typeof v === 'number' && Number.isFinite(Math.fround(v))),
    'Invalid weights at ' + label,
  )
  return Float32Array.from(source as number[])
}

/** Inspect one active scene in unmodified glTF coordinates and hierarchy order. */
export function readVrmScene(bytes: Uint8Array): VrmScene {
  const glb = parseGlb(bytes)
  const { root } = glb
  const avatar = readAvatar(root)
  if (root.extensionsRequired !== undefined) {
    check(Array.isArray(root.extensionsRequired), 'Invalid extensionsRequired')
    for (const ext of root.extensionsRequired)
      check(ext === 'VRMC_vrm' || ext === 'VRM', 'Unsupported required extension ' + ext)
  }
  const { read } = createAccessors(glb)
  const meshes = table(root.meshes, 'meshes')
  const nodes = table(root.nodes, 'nodes')
  const skins = root.skins === undefined ? [] : table(root.skins, 'skins')
  const materials = root.materials === undefined ? [] : table(root.materials, 'materials')
  const matrices = new Map<bigint, Float64Array>()
  const parts: VrmPart[] = []
  const remaining = {
    vertices: 1_000_000,
    indices: 64 * 1024 * 1024,
    nodes: 262144,
    morphs: 8_000_000,
    channels: 65536,
  }
  for (const node of avatar.nodes.values()) {
    if (node.mesh === null) continue
    const source = meshes[node.mesh]
    check(source, 'Missing mesh ' + node.mesh)
    const primitives = table(source.primitives, 'primitives')
    check(parts.length + primitives.length <= 4096, 'Too many mesh primitives')
    const count = targetCount(primitives[0]!)
    remaining.channels -= count * primitives.length
    check(count <= 4096 && remaining.channels >= 0, 'Too many morph targets')
    const defaults = initialWeights(source.weights, count, 'mesh ' + node.mesh)
    const override = nodes[node.id]!.weights
    const blendShapeWeights =
      override === undefined ? defaults : initialWeights(override, count, 'node ' + node.id)
    const { inverseBind, ...palette } = bind(avatar, node, skins, read, matrices, remaining)
    const rendererId = BigInt(node.id)
    const name =
      (typeof source.name === 'string' && source.name) || node.name || 'Mesh ' + node.mesh
    for (const [primitive, item] of primitives.entries()) {
      const material = item.material === undefined ? null : uint(item.material, 'material')
      check(material === null || materials[material], 'Missing material ' + material)
      const names = labels(source, item, count)
      const { geometry, slots } = readPrimitive(
        read,
        item,
        names,
        node.skin === null ? null : palette.bones.length,
        remaining,
      )
      parts.push({
        primitive,
        slots,
        skin: node.skin,
        mesh: { ...geometry, name, inverseBind },
        rig: {
          ...palette,
          blendShapeWeights,
          meshId: BigInt(node.mesh),
          rendererId,
          transformId: rendererId,
          materials: [material === null ? null : BigInt(material)],
        },
      })
    }
  }
  check(parts.length, 'No mesh nodes in the active VRM scene')
  return { avatar, parts }
}

/** Mesh accessors and skin data can be shared by multiple nodes and primitives. */
export function vrmTransfers(scene: VrmScene) {
  const buffers = new Set<ArrayBuffer>()
  for (const { mesh, rig } of scene.parts) {
    const fields = [
      mesh.positions,
      mesh.normals,
      mesh.weights,
      mesh.joints,
      mesh.indices,
      mesh.inverseBind,
      rig.world,
      rig.blendShapeWeights,
    ]
    for (const target of mesh.blendShapes.channels) {
      if ('positions' in target && target.positions) fields.push(target.positions)
      if ('normals' in target && target.normals) fields.push(target.normals)
    }
    for (const view of fields) if (view.buffer instanceof ArrayBuffer) buffers.add(view.buffer)
  }
  return [...buffers]
}
