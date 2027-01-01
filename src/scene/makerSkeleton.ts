import { openSerializedBundle, resolveBundleObject } from '../assets/bundleObject'
import { createRigReader } from '../assets/rig'
import type { UnityDecoder } from '../assets/unity'
import type { ByteSource } from '../io/source'
import type { MakerNode } from './makerPose'
import { createMakerBoneList } from './wardrobeBones'

/** Assemble the high-poly skeleton in character space. The head and
 * tongue are independent exports. Neither participates in the body's
 * original name lookup, even when both branches contain the same joint. */
export async function readMakerSkeleton(
  source: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const { stream, file } = await openSerializedBundle(source, decode, signal)
  try {
    const reader = createRigReader(stream, file)
    const nodes: MakerNode[] = []
    const indices = new Map<bigint, number>()
    async function append(name: string, parent: number) {
      const object = await resolveBundleObject(stream, file, name, 1, signal)
      const hierarchy = await reader.prefab(object.pathId, signal)
      const root = nodes.length
      const members = new Set<number>()
      for (const n of hierarchy.nodes.values()) {
        const owner = n.parent === null ? parent : indices.get(n.parent)
        if (
          owner === undefined ||
          (n.parent !== null && !members.has(owner)) ||
          indices.has(n.id) ||
          nodes.length >= 65536
        )
          throw new Error('Invalid Maker skeleton branch: ' + name)
        indices.set(n.id, nodes.length)
        members.add(nodes.length)
        nodes.push({
          name: n.name,
          parent: owner,
          local: Float32Array.of(...n.position, ...n.rotation, ...n.scale),
        })
      }
      if (nodes[root]?.name !== name) throw new Error('Mismatched Maker skeleton root: ' + name)
      return { root, members }
    }

    function follow(parent: number, ...names: string[]) {
      for (const name of names) {
        let next: number | undefined
        for (const [i, node] of nodes.entries()) {
          if (node.parent !== parent || node.name !== name) continue
          if (next !== undefined) throw new Error('Ambiguous Maker skeleton joint: ' + name)
          next = i
        }
        if (next === undefined) throw new Error('Missing Maker skeleton joint: ' + name)
        parent = next
      }
      return parent
    }
    const body = await append('p_cf_body_bone', -1)
    const joints = follow(body.root, 'cf_j_root')
    const rootBone = follow(joints, 'cf_n_height', 'cf_j_hips')
    // Register the joint branch before attaching either additional prefab.
    // The sibling control targets under cf_t_root never own skin weights.
    const targets = createMakerBoneList(nodes, 'body', joints, rootBone)
    const socket = follow(
      rootBone,
      'cf_j_spine01',
      'cf_j_spine02',
      'cf_j_spine03',
      'cf_j_neck',
      'cf_j_head',
      'cf_s_head',
    )
    const head = await append('p_cf_head_bone', socket)
    follow(head.root, 'cf_J_N_FaceRoot')
    const tongue = await append('p_tang2', socket)
    follow(tongue.root, 'cf_j_tang_01')
    signal?.throwIfAborted()
    return {
      nodes,
      indices,
      rootBone,
      anchor: head.root,
      socket,
      tongue: tongue.root,
      body: { ...targets, nodeCount: nodes.length },
      head: createMakerBoneList(nodes, 'head', head.root, rootBone, head.members),
    }
  } finally {
    stream.clearCache()
  }
}

export type MakerSkeleton = Awaited<ReturnType<typeof readMakerSkeleton>>
