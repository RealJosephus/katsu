import type { readMakerHeadRig } from './makerHead'
import type { MakerNode } from './makerPose'
import { assignWardrobeWeights, createMakerBoneList } from './wardrobeBones'

type Head = Awaited<ReturnType<typeof readMakerHeadRig>>

/** Bind only the original face skeleton. Hair, cameras and other attachments
 * can occupy the same branch and can repeat names from the source prefab. */
export function mountMakerHead(
  head: Head,
  pose: readonly MakerNode[],
  anchor: number,
  rootBone: number,
) {
  if (
    !Number.isInteger(anchor) ||
    !Number.isInteger(rootBone) ||
    pose[anchor]?.name !== 'p_cf_head_bone' ||
    pose[rootBone]?.name !== 'cf_j_hips'
  )
    throw new Error('Invalid Maker head anchor or root bone')

  const children = new Map<number, Map<string, number>>()
  for (const [i, { parent, name }] of pose.entries()) {
    if (!Number.isInteger(parent) || parent < -1 || parent >= i)
      throw new Error('Expected parent-first Maker head pose')
    let siblings = children.get(parent)
    if (!siblings) children.set(parent, (siblings = new Map()))
    siblings.set(name, siblings.has(name) ? -1 : i)
  }
  let ancestor = anchor
  while (ancestor !== -1 && ancestor !== rootBone) ancestor = pose[ancestor]!.parent
  if (ancestor === -1) throw new Error('Disconnected Maker head anchor')
  function child(parent: number, name: string) {
    const index = children.get(parent)?.get(name)
    if (index === -1) throw new Error('Ambiguous Maker head child: ' + name)
    return index
  }

  const nodes = pose.slice()
  const indices = new Map<bigint, number>()
  const members = new Set<number>()
  const mounted = new Set<number>()
  const previous = child(anchor, 'ct_head')
  // Replace matching transforms in place, keeping downstream pose indices
  // stable. An initial attachment appends the retained branch instead.
  for (const node of head.hierarchy.nodes.values()) {
    const { id, position, rotation, scale } = node
    const bone = head.skeleton.get(node.name) === id
    const parent =
      node.parent === null || id === head.skeleton.get('cf_J_N_FaceRoot')
        ? anchor
        : indices.get(node.parent)
    if (parent === undefined) throw new Error('Missing Maker head parent')
    const name = node.parent === null ? 'ct_head' : node.name
    const i = !bone && previous === undefined ? nodes.length : child(parent, name)
    if (i === undefined || mounted.has(i) || members.has(i))
      throw new Error('Mismatched Maker head hierarchy at ' + name)
    if (bone) members.add(i)
    else mounted.add(i)
    // The persistent bones keep their identity but take the new prefab's
    // rest pose. Shape controls overwrite only their masked axes.
    nodes[i] = { name, parent, local: Float32Array.of(...position, ...rotation, ...scale) }
    indices.set(id, i)
  }
  if (previous !== undefined) {
    for (const [i, node] of pose.entries())
      if (mounted.has(node.parent) && !mounted.has(i))
        throw new Error('Unexpected attachment under the old Maker head')
  }

  const root = indices.get(head.hierarchy.roots[0]!)!
  const faceRoot = indices.get(head.skeleton.get('cf_J_N_FaceRoot')!)!
  const target = createMakerBoneList(nodes, 'head', faceRoot, rootBone, members)
  const { assigned, removed } = assignWardrobeWeights(head, target)
  if (removed.size !== members.size || assigned.size !== head.parts.length)
    throw new Error('Incomplete Maker head assignment')
  const joints = new Map(Array.from(head.joints, ([name, id]) => [name, indices.get(id)!]))
  const expressions = new Map(head.face.targets.map((t) => [t.rendererId, t]))
  const renderers = new Map(
    Array.from(assigned, ([id, skin]) => {
      const { part, bones } = skin
      if (skin.rootBone !== rootBone || bones.some((i) => !members.has(i)))
        throw new Error('Invalid Maker head palette')
      const transform = indices.get(part.rig.transformId)!
      const geometry = skin.skin()
      const expression = expressions.get(id)
      const materials = head.materials?.get(id)
      const node = head.hierarchy.nodes.get(part.rig.transformId)!
      return [id, { part, node, transform, geometry, expression, materials }]
    }),
  )
  return { id: head.id, nodes, root, indices, joints, renderers, target }
}
