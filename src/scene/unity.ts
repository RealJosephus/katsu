import type { ByteSource } from '../io/source'
import { assertOrigin } from '../io/source'
import type { SerializedFile } from '../assets/serialized'
import { readMesh, type UnityMesh } from '../assets/mesh'
import { createRigReader, type UnityRig, type PrefabHierarchy } from '../assets/rig'

export interface RiggedPart<M = bigint | null> {
  readonly mesh: UnityMesh
  readonly rig: UnityRig<M>
  readonly slots: readonly number[]
}

export interface RiggedScene {
  readonly parts: readonly RiggedPart[]
}

export function linkPart<M>(mesh: UnityMesh, rig: UnityRig<M>): RiggedPart<M> {
  assertOrigin(mesh.range, rig.origin)
  if (mesh.pathId !== rig.meshId)
    throw new Error('Mesh does not belong to renderer ' + rig.rendererId)
  if (!mesh.indices.length || !mesh.vertexCount || mesh.weights.length !== mesh.vertexCount * 4)
    throw new Error('Missing skinned geometry at Mesh ' + mesh.pathId)
  if (rig.blendShapeWeights.length > mesh.blendShapes.channels.length)
    throw new Error('More weights than blend shapes at renderer ' + rig.rendererId)
  const used = new Set<number>()
  for (let i = 0; i < mesh.weights.length; i++) {
    if (mesh.weights[i] === 0) continue
    const slot = mesh.joints[i]!
    if (rig.bones[slot] == null || slot >= mesh.inverseBind.length / 16)
      throw new Error(
        'Missing weighted slot ' +
          slot +
          ' at renderer ' +
          rig.rendererId +
          ', vertex ' +
          Math.floor(i / 4),
      )
    used.add(slot)
  }
  if (!used.size) throw new Error('No weighted joints at renderer ' + rig.rendererId)
  return { mesh, rig, slots: [...used].sort((a, b) => a - b) }
}

type Reader = ReturnType<typeof createRigReader>
type RigidRig = Awaited<ReturnType<Reader['rigid']>>['rig']

export type PrefabPart<M = bigint | null> = { readonly enabled: boolean } & (
  | { readonly kind: 'rigid'; readonly mesh: UnityMesh; readonly rig: RigidRig }
  | ({ readonly kind: 'skinned' } & RiggedPart<M>)
)
export interface PrefabScene<M = bigint | null> {
  readonly hierarchy: PrefabHierarchy
  readonly parts: readonly PrefabPart<M>[]
}

function meshReader(source: ByteSource, file: SerializedFile, signal?: AbortSignal) {
  const meshes = new Map<bigint, UnityMesh>()
  let bytes = 0,
    vertices = 0,
    indexBytes = 0,
    nodes = 0,
    sections = 0,
    parts = 0
  return async (rig: UnityRig<unknown> | RigidRig) => {
    let mesh = meshes.get(rig.meshId)
    if (!mesh) {
      bytes += file.objects.get(rig.meshId)!.range.length
      if (bytes > 128 * 1024 * 1024)
        throw new RangeError('Meshes exceed the inspection byte budget')
      mesh = await readMesh(source, file, rig.meshId, signal)
      meshes.set(rig.meshId, mesh)
    }
    vertices += mesh.vertexCount
    indexBytes += mesh.indices.byteLength
    nodes += rig.nodes.size + ('bones' in rig ? rig.bones.length : 0)
    sections += mesh.submeshes.length
    if (
      vertices > 1_000_000 ||
      indexBytes > 64 * 1024 * 1024 ||
      nodes > 262144 ||
      sections > 65536 ||
      ++parts > 4096
    )
      throw new RangeError('Geometry exceeds the inspection budget')

    return mesh
  }
}

/** One inspection resolves only local references in one immutable serialized file. */
export async function readRiggedScene(
  source: ByteSource,
  file: SerializedFile,
  signal?: AbortSignal,
): Promise<RiggedScene> {
  signal?.throwIfAborted()
  assertOrigin(source, file.metadata)
  const reader = createRigReader(source, file)
  const parts: RiggedPart[] = []
  const mesh = meshReader(source, file, signal)
  for (const record of file.objects.values()) {
    if (record.classId !== 137) continue
    const rig = await reader.read(record.pathId, signal)
    parts.push(linkPart(await mesh(rig), rig))
  }
  signal?.throwIfAborted()
  if (!parts.length) throw new Error('No SkinnedMeshRenderer objects in this file.')
  return { parts }
}

/** Keep all components, including inactive objects and script references.
 * A valid empty prefab still owns its hierarchy and has no drawable parts. */
export function readPrefabScene(
  source: ByteSource,
  file: SerializedFile,
  gameObjectId: bigint,
  signal?: AbortSignal,
): Promise<PrefabScene> {
  const reader = createRigReader(source, file)
  return readParts(source, file, gameObjectId, reader, reader.skinned, signal)
}

/** Some character skins share materials across files. Only material slots
 * can retain external links. The entire mesh and joint closure stays local. */
export function readLinkedSkinPrefab(
  source: ByteSource,
  file: SerializedFile,
  gameObjectId: bigint,
  signal?: AbortSignal,
) {
  const reader = createRigReader(source, file)
  return readParts(source, file, gameObjectId, reader, reader.linkedSkin, signal)
}

async function readParts<M>(
  source: ByteSource,
  file: SerializedFile,
  gameObjectId: bigint,
  reader: Reader,
  skin: (id: bigint, signal?: AbortSignal) => Promise<{ rig: UnityRig<M>; enabled: boolean }>,
  signal?: AbortSignal,
): Promise<PrefabScene<M>> {
  const hierarchy = await reader.prefab(gameObjectId, signal)
  const parts: PrefabPart<M>[] = []
  const mesh = meshReader(source, file, signal)
  for (const node of hierarchy.nodes.values()) {
    for (const component of node.components) {
      if (!component || (component.classId !== 137 && component.classId !== 23)) continue
      const { pathId: id } = component
      const renderer =
        component.classId === 137 ? await skin(id, signal) : await reader.rigid(id, signal)
      const { rig, enabled } = renderer
      if (rig.transformId !== node.id || rig.gameObjectId !== node.gameObjectId)
        throw new Error('Mismatched prefab renderer ' + id)
      for (const transform of rig.nodes.keys()) {
        if (!hierarchy.nodes.has(transform))
          throw new Error('Renderer ' + id + ' references a Transform outside its prefab')
      }
      const data = await mesh(rig)
      if ('bones' in rig) parts.push({ kind: 'skinned', enabled, ...linkPart(data, rig) })
      else {
        if (!data.indices.length || !data.vertexCount)
          throw new Error('Missing rigid geometry at Mesh ' + data.pathId)
        parts.push({ kind: 'rigid', enabled, mesh: data, rig })
      }
    }
  }
  signal?.throwIfAborted()
  return { hierarchy, parts }
}

/** Deduplicate shared mesh buffers before the worker gives up ownership. */
export function sceneTransfers(scene: RiggedScene | PrefabScene<unknown>) {
  const transfers = new Set<ArrayBuffer>()
  for (const { mesh, rig } of scene.parts) {
    const shapes = mesh.blendShapes
    const fields = [
      ...('world' in rig ? [rig.world, rig.blendShapeWeights] : []),
      rig.rendererWorld,
      mesh.positions,
      mesh.normals,
      mesh.tangents,
      mesh.colors,
      ...mesh.uv,
      mesh.indices,
      mesh.weights,
      mesh.joints,
      mesh.inverseBind,
      mesh.boneNameHashes,
      shapes.fullWeights,
      shapes.indices,
      shapes.positions,
      shapes.normals,
      shapes.tangents,
    ]
    for (const view of fields) if (view?.buffer instanceof ArrayBuffer) transfers.add(view.buffer)
  }
  return [...transfers]
}
