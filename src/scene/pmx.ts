import { readPmx } from '../formats/pmx'
import { jointPalette, type TransformNode } from '../assets/transforms'
import type { GeometryPart } from './geometry'

export interface PmxScene {
  readonly parts: readonly [GeometryPart]
  readonly morphs: readonly number[]
  readonly materialNames: readonly string[]
}

/** Native rest geometry and direct vertex morphs. No motion, IK or physics is applied. */
export function readPmxScene(bytes: Uint8Array): PmxScene {
  const model = readPmx(bytes)
  const { positions, normals, weights, joints, indices, vertexCount } = model
  if (!indices.length) throw new Error('No triangles in this PMX model.')
  const nodes = new Map<bigint, TransformNode>()
  const bones = model.bones.map((b) => BigInt(b.id))
  const inverseBind = new Float32Array(bones.length * 16)
  for (const index of model.order) {
    const bone = model.bones[index]!
    const parent = bone.parent < 0 ? undefined : model.bones[bone.parent]
    const id = BigInt(index)
    const p = bone.position
    function local(i: number) {
      return p[i]! - (parent?.position[i] ?? 0)
    }
    nodes.set(id, {
      id,
      name: bone.name.value || bone.nameEn.value,
      parent: parent ? BigInt(parent.id) : null,
      position: [local(0), local(1), local(2)],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    })
    inverseBind.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0]!, -p[1]!, -p[2]!, 1], index * 16)
  }
  const slots = new Set<number>()
  for (let i = 0; i < weights.length; i++) if (weights[i] !== 0) slots.add(joints[i]!)
  if (!slots.size) throw new Error('No weighted bones in this PMX model.')
  const morphs: number[] = []
  const channels = []
  for (const m of model.morphs) {
    if (m.type !== 1) continue
    morphs.push(m.id)
    const indices = new Uint32Array(m.entries.length)
    const positions = new Float32Array(3 * indices.length)
    for (const [i, entry] of m.entries.entries()) {
      indices[i] = entry.vertex
      positions.set(entry.displacement, 3 * i)
    }
    channels.push({ indices, positions, name: m.name.value || m.nameEn.value || 'Morph ' + m.id })
  }
  const mesh = {
    name: model.name.value || model.nameEn.value || 'PMX',
    deforms: model.deforms,
    ...(model.sdef && { sdef: model.sdef }),
    positions,
    normals,
    weights,
    joints,
    inverseBind,
    indices,
    vertexCount,
    blendShapes: { channels },
    submeshes: model.materials.map(({ firstIndex, indexCount }) => ({ firstIndex, indexCount })),
  }
  const rig = {
    rendererId: 0n,
    meshId: 0n,
    transformId: 0n,
    nodes,
    bones,
    world: jointPalette(nodes, bones, new Map()),
    blendShapeWeights: new Float32Array(channels.length),
    materials: model.materials.map((_, i) => BigInt(i)),
  }
  return {
    parts: [{ mesh, rig, slots: [...slots].sort((a, b) => a - b) }],
    morphs,
    materialNames: model.materials.map((m) => m.name.value || m.nameEn.value),
  }
}
