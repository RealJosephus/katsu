import { makerMatrix, type MakerNode } from './makerPose'
import type { PrefabScene } from './unity'
import type { MakerBoneList } from './wardrobeBones'

export interface BoneImplant {
  readonly pathId: bigint
  readonly trfSrc: bigint | null
  readonly trfDst: bigint | null
}

interface ImplantIssue {
  readonly pathId: bigint
  readonly reason: 'invalid' | 'missing'
}

/** Mod Bone Implantor 1.1.2 moves entire subtrees with SetParent(false).
 * A destination is a name in the original character skeleton. Only the
 * source Transform identity can identify a moved bone in a skin. */
export function implantWardrobeBones(
  scene: PrefabScene<unknown>,
  target: MakerBoneList,
  processes: readonly BoneImplant[],
  firstNode: number,
) {
  const { nodes: source } = scene.hierarchy
  if (
    !Number.isInteger(firstNode) ||
    firstNode < target.nodeCount ||
    firstNode + source.size > 0xffffffff
  )
    throw new Error('Invalid first wardrobe bone index')
  const anchors = new Map<bigint, number>()
  const issues: ImplantIssue[] = []
  for (const { pathId, trfSrc, trfDst } of processes) {
    if (trfSrc === null || trfDst === null || trfSrc === trfDst) {
      issues.push({ pathId, reason: 'invalid' })
      continue
    }
    const parent = target.nodes.get(source.get(trfDst)!.name)
    if (parent === undefined) issues.push({ pathId, reason: 'missing' })
    else anchors.set(trfSrc, parent)
  }
  const indices = new Map<bigint, number>()
  const nodes: MakerNode[] = []
  const moved = new Set<bigint>()
  // An explicit nested move overrides its inherited parent. Inactive bones
  // travel with the source even though the renderer search skips them.
  if (anchors.size) {
    for (const node of source.values()) {
      const { id, name, position, rotation, scale } = node
      const parent =
        anchors.get(id) ?? (node.parent === null ? undefined : indices.get(node.parent))
      if (parent === undefined) continue
      indices.set(id, firstNode + nodes.length)
      nodes.push({ name, parent, local: Float32Array.of(...position, ...rotation, ...scale) })
      // The prefab root remains the starting point of GetComponentsInChildren
      // even when that root has itself been reparented.
      if (node.parent !== null && (anchors.has(id) || moved.has(node.parent))) moved.add(id)
    }
  }
  // With no live skin the plugin returns to stock assignment. Unity rejects
  // Destroy(Transform), so the reparented nodes still exist in that case.
  const renderers = new Set<bigint>()
  if (processes.length) {
    for (const part of scene.parts) {
      if (part.kind !== 'skinned') continue
      const node = source.get(part.rig.transformId)!
      if (!moved.has(node.id) && (node.parent === null || node.activeInHierarchy))
        renderers.add(part.rig.rendererId)
    }
  }
  /** Scope the added nodes to this garment. A swap can reuse the same base
   * pose, and a second garment can start at the end of the extended pose. */
  const extend = (world: readonly Float64Array[]) => extendWardrobePose(world, firstNode, nodes)
  return { moved, implants: { indices, nodes, issues, renderers, extend } }
}

export function extendWardrobePose(
  world: readonly Float64Array[],
  firstNode: number,
  nodes: readonly MakerNode[],
) {
  if (world.length !== firstNode) throw new Error('Mismatched wardrobe pose size')
  const result = world.slice()
  for (const node of nodes) {
    const parent = result[node.parent]
    if (node.parent !== -1 && (parent?.length !== 16 || !parent.every(Number.isFinite)))
      throw new Error('Invalid wardrobe bone parent at ' + node.name)
    result.push(makerMatrix(node, node.local, 0, result))
  }
  return result
}
