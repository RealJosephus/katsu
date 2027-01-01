import { crc32 } from '../io/crc32'
import type { ByteSource } from '../io/source'
import { readTransformClip } from './animationClip'
import { defaultAnimatorMotion, readAnimatorController, readAnimatorRig } from './animator'
import { openSerializedBundle, resolveBundleObject } from './bundleObject'
import { createRigReader } from './rig'
import type { UnityDecoder } from './unity'

const utf8 = new TextEncoder()

/** Some pole targets exist only on the explicit hierarchy. Keep the
 * Avatar's mappings and reject conflicting or repeated hierarchy paths. */
export function makerAnimationPaths(
  nodes: Iterable<{ id: bigint; parent: bigint | null; name: string }>,
  avatar: ReadonlyMap<number, string>,
) {
  const paths = new Map(avatar)
  const hierarchy = new Map<bigint, string>()
  const present = new Set<number>()
  for (const { id, parent, name } of nodes) {
    const prefix = parent === null ? '' : hierarchy.get(parent)
    if (prefix === undefined || !name || name.includes('/') || hierarchy.has(id))
      throw new Error('Invalid Maker animation hierarchy')
    const path = parent === null ? '' : prefix ? prefix + '/' + name : name
    const hash = crc32(utf8.encode(path))
    if (present.has(hash) || (paths.has(hash) && paths.get(hash) !== path))
      throw new Error('Ambiguous Maker animation path: ' + path)
    hierarchy.set(id, path)
    present.add(hash)
    paths.set(hash, path)
  }
  if (!hierarchy.size) throw new Error('Missing Maker animation hierarchy')
  return { paths, present }
}

async function bodyRig(base: ByteSource, decode: UnityDecoder, signal?: AbortSignal) {
  const { stream, file } = await openSerializedBundle(base, decode, signal)
  try {
    const owner = await resolveBundleObject(stream, file, 'p_cf_body_bone', 1, signal)
    const rig = await readAnimatorRig(stream, file, owner.pathId, signal)
    const current = rig.animator.links.pointers.filter((p) => p.field === 'm_Controller')
    if (
      !rig.enabled ||
      !rig.animator.flag('m_ApplyRootMotion') ||
      current.length !== 1 ||
      current[0]?.kind !== 'null' ||
      current[0].type !== 'PPtr<RuntimeAnimatorController>'
    )
      throw new Error('Unsupported Maker body Animator')
    const hierarchy = await createRigReader(stream, file).prefab(owner.pathId, signal)
    if (
      hierarchy.roots.length !== 1 ||
      hierarchy.roots[0] !== rig.transformId ||
      hierarchy.nodes.get(rig.transformId)?.name !== 'p_cf_body_bone'
    )
      throw new Error('Mismatched Maker body Animator')
    return {
      range: rig.range,
      avatarId: rig.avatarId,
      ...makerAnimationPaths(hierarchy.nodes.values(), rig.paths),
    }
  } finally {
    stream.clearCache()
  }
}

/** Maker assigns the pose controller after loading the body. The clip
 * reference and its byte range therefore belong to the pose archive. */
export async function readMakerIdle(
  base: ByteSource,
  poses: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const rig = await bodyRig(base, decode, signal)
  const { stream, file } = await openSerializedBundle(poses, decode, signal)
  try {
    const controller = await resolveBundleObject(stream, file, 'custom_pose', 91, signal)
    const fields = await readAnimatorController(stream, file, controller.pathId, signal)
    const motion = defaultAnimatorMotion(fields, 'selector')
    const state = { ...motion, controllerId: controller.pathId, range: fields.links.range }
    const clip = await readTransformClip(stream, file, { ...state, paths: rig.paths }, signal)
    if (
      !state.loop ||
      state.speed <= 0 ||
      clip.bindings.some((b) => !b.path || !rig.present.has(b.hash))
    )
      throw new Error('Unsupported Maker idle animation')
    signal?.throwIfAborted()
    return { state, clip, body: { range: rig.range, avatarId: rig.avatarId } }
  } finally {
    stream.clearCache()
  }
}

export type MakerIdle = Awaited<ReturnType<typeof readMakerIdle>>
