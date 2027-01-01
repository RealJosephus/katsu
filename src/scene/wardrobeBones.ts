import type { MakerNode } from './makerPose'
import type { PrefabPart, PrefabScene } from './unity'
import { implantWardrobeBones, type BoneImplant } from './wardrobeImplants'
import { createWardrobeBounds, type WardrobeBounds } from './wardrobeBounds'

type Skin = Extract<PrefabPart, { kind: 'skinned' }>
type Target = Pick<MakerNode, 'name' | 'parent'>

export interface MakerBoneList {
  readonly kind: 'body' | 'head'
  readonly nodes: ReadonlyMap<string, number>
  /** Size of the pose, including unnamed targets and other branches. */
  readonly nodeCount: number
  readonly rootBone: number | null
}

/** Snapshot the hierarchy when the body or head is attached. Later additions
 * such as hair must not become targets. A completed scene can supply the
 * original membership while keeping its current Maker pose indices. */
export function createMakerBoneList(
  nodes: readonly Target[],
  kind: MakerBoneList['kind'],
  root: number,
  rootBone: number | null,
  members?: ReadonlySet<number>,
): MakerBoneList {
  function valid(i: number) {
    return Number.isInteger(i) && i >= 0 && i < nodes.length
  }
  if (!valid(root) || (rootBone !== null && !valid(rootBone)) || (members && !members.has(root)))
    throw new Error('Invalid Maker skeleton root')
  const children = new Map<number, number[]>()
  for (const [i, node] of nodes.entries()) {
    if (members && !members.has(i)) continue
    if (!Number.isInteger(node.parent) || node.parent < -1 || node.parent >= i)
      throw new Error('Expected parent-first Maker skeleton')
    const siblings = children.get(node.parent) ?? []
    siblings.push(i)
    children.set(node.parent, siblings)
  }
  const names = new Map<string, number>()
  const stack = [root]
  let count = 0
  while (stack.length) {
    const index = stack.pop()!
    const name = nodes[index]!.name
    // CreateBoneList visits siblings in Transform order. The first name wins.
    if (!names.has(name)) names.set(name, index)
    count++
    const next = children.get(index)
    if (next) for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]!)
  }
  if (members && count !== members.size) throw new Error('Disconnected Maker bone list')
  return { kind, nodes: names, rootBone, nodeCount: nodes.length }
}

function makerSkin(part: Skin, bones: readonly number[]) {
  const { mesh, rig } = part
  const missing = part.slots.find((slot) => bones[slot] === -1)
  if (missing !== undefined)
    throw new Error(
      'Missing weighted Maker bone at renderer ' + rig.rendererId + ', slot ' + missing,
    )
  const uv = mesh.uv[0]
  if (!uv) throw new Error('Missing wardrobe UVs at renderer ' + rig.rendererId)
  const { positions, normals, weights, joints, inverseBind, tangents } = mesh
  return {
    name: rig.nodes.get(rig.transformId)!.name,
    bones,
    positions,
    normals,
    weights,
    joints,
    inverseBind,
    uv,
    basis: { tangents, normals: 'linear' as const },
  }
}

/** Keep source PathIDs separate from Maker indices. Never compact missing
 * slots or rewrite the imported geometry. */
export function assignWardrobeWeights(
  scene: PrefabScene,
  target: MakerBoneList,
  processes: readonly BoneImplant[] = [],
  firstNode = target.nodeCount,
) {
  const { nodes } = scene.hierarchy
  const { implants, moved } = implantWardrobeBones(scene, target, processes, firstNode)
  const { renderers } = implants
  const rootName = target.kind === 'body' ? 'cf_j_root' : 'cf_J_N_FaceRoot'
  const removed = new Set<bigint>()
  let detached: bigint | null = null
  for (const node of nodes.values()) {
    if (moved.has(node.id)) continue
    if (detached === null && node.name === rootName) detached = node.id
    if (node.id === detached || (node.parent !== null && removed.has(node.parent)))
      removed.add(node.id)
  }
  const visited = new Set<bigint>()
  const assigned = new Map<bigint, ReturnType<typeof assign>>()
  function assign(part: Skin) {
    const { rig } = part
    const node = nodes.get(rig.transformId)!
    const bones = rig.bones.map((id, slot) => {
      if (id === null && renderers.size) return -1
      if (id === null)
        throw new Error('Null source bone at renderer ' + rig.rendererId + ', slot ' + slot)
      const implanted = renderers.size ? implants.indices.get(id) : undefined
      return implanted ?? target.nodes.get(nodes.get(id)!.name) ?? -1
    })
    const missing = part.slots.filter((slot) => bones[slot] === -1)
    const cloth = node.components.some((c) => c?.classId === 183)
    // Cloth keeps its named root. Ordinary skins use the character's
    // A_ROOTBONE reference when available, even for head assignments.
    let rootBone: number | bigint | null = cloth ? null : target.rootBone
    if (rootBone === null && rig.rootBone !== null) {
      const source = rig.rootBone
      rootBone =
        target.nodes.get(nodes.get(source)!.name) ??
        implants.indices.get(source) ??
        (removed.has(source) ? null : source)
    }
    let compiled: WardrobeBounds | undefined
    function bounds() {
      if (!rig.savedBounds) return null
      return (compiled ??= createWardrobeBounds(
        part.mesh,
        bones,
        rootBone ?? rig.transformId,
        rig.savedBounds.updateWhenOffscreen,
      ))
    }
    function skin() {
      const input = makerSkin(part, bones)
      const region = bounds()
      return { ...input, ...(region && { culling: region }) }
    }
    return { part, bones, missing, rootBone, bounds, skin }
  }
  for (const part of scene.parts) {
    if (part.kind !== 'skinned') continue
    if (renderers.size) {
      if (!renderers.has(part.rig.rendererId)) continue
    } else {
      // Stock KK resolves only the first skin per Transform, even when inactive.
      if (moved.has(part.rig.transformId) || visited.has(part.rig.transformId)) continue
      visited.add(part.rig.transformId)
    }
    assigned.set(part.rig.rendererId, assign(part))
  }
  const retained = scene.parts.filter((part) => !removed.has(part.rig.transformId))
  return { detached, removed, retained, assigned, implants }
}
