import type { ByteSource } from '../io/source'
import { assertOrigin } from '../io/source'
import type { SerializedFile } from '../assets/serialized'
import { readMesh, type UnityMesh } from '../assets/mesh'
import { createRigReader, type UnityRig } from '../assets/rig'

export interface RiggedPart {
  readonly mesh: UnityMesh
  readonly rig: UnityRig
  readonly slots: readonly number[]
}

export interface RiggedScene {
  readonly parts: readonly RiggedPart[]
}

export function linkPart(mesh: UnityMesh, rig: UnityRig): RiggedPart {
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

/** One inspection resolves only local references in one immutable serialized file. */
export async function readRiggedScene(
  source: ByteSource,
  file: SerializedFile,
  signal?: AbortSignal,
): Promise<RiggedScene> {
  signal?.throwIfAborted()
  assertOrigin(source, file.metadata)
  const reader = createRigReader(source, file)
  const meshes = new Map<bigint, UnityMesh>()
  const parts: RiggedPart[] = []
  let bytes = 0,
    vertices = 0,
    indexBytes = 0,
    nodes = 0,
    sections = 0
  for (const record of file.objects.values()) {
    if (record.classId !== 137) continue
    const rig = await reader.read(record.pathId, signal)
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
    nodes += rig.nodes.size + rig.bones.length
    sections += mesh.submeshes.length
    if (
      vertices > 1_000_000 ||
      indexBytes > 64 * 1024 * 1024 ||
      nodes > 262144 ||
      sections > 65536 ||
      parts.length >= 4096
    )
      throw new RangeError('Geometry exceeds the inspection budget')
    parts.push(linkPart(mesh, rig))
  }
  signal?.throwIfAborted()
  if (!parts.length) throw new Error('No SkinnedMeshRenderer objects in this file.')
  return { parts }
}

/** Deduplicate shared mesh buffers before the worker gives up ownership. */
export function sceneTransfers(scene: RiggedScene) {
  const transfers = new Set<ArrayBuffer>()
  for (const { mesh, rig } of scene.parts) {
    const shapes = mesh.blendShapes
    const fields = [
      rig.world,
      rig.rendererWorld,
      rig.blendShapeWeights,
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
