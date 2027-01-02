import { crc32 } from '../io/crc32'
import { assertOrigin, type ByteSource } from '../io/source'
import { readTransformClip, type TransformClip } from './animationClip'
import { defaultAnimatorMotion, readAnimatorController, readAnimatorRig } from './animator'
import { openSerializedBundle, resolveBundleObject } from './bundleObject'
import { makerComponentReader } from './makerComponents'
import { readMakerDynamics } from './makerDynamics'
import { readMakerIkRig } from './makerIkRig'
import { parseMakerMotionIk, selectMakerMotionIk } from './makerMotionIk'
import { resolveMakerNeck } from './makerNeck'
import { readObjectFields, type ObjectFields } from './objectFields'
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
  return { paths, present, hierarchy }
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
    const mapping = makerAnimationPaths(hierarchy.nodes.values(), rig.paths)
    const root = hierarchy.nodes.get(rig.transformId)!
    if (!root.activeInHierarchy) throw new Error('Inactive Maker body root')
    const components = makerComponentReader(stream, file, signal)
    const ownerScripts = await components(root)
    const ik = await readMakerIkRig(components, ownerScripts, hierarchy, mapping.hierarchy)
    const dynamics = readMakerDynamics(ownerScripts.all('DynamicBone_Ver02'), mapping.hierarchy)
    const neck = await resolveMakerNeck(stream, file, signal)
    if (
      neck.states[0]?.lookType !== 3 ||
      neck.states[3]?.lookType !== 0 ||
      mapping.hierarchy.get(neck.neck.id) !== ik.chains.torso.bones[3] ||
      mapping.hierarchy.get(neck.head.id) !== ik.chains.torso.head
    )
      throw new Error('Mismatched Maker idle neck controller')
    return {
      range: rig.range,
      avatarId: rig.avatarId,
      ik,
      dynamics,
      neck,
      paths: mapping.paths,
      present: mapping.present,
    }
  } finally {
    stream.clearCache()
  }
}

/** In the original body controller a binding that is constant across all
 * poses is initialized on bind. It is not replaced on every frame. Clip
 * ordering and streamed, dense and constant partitions can all differ. */
export function makerIdleWrites(clip: TransformClip) {
  const slots = new Map(clip.bindings.map(({ hash, channel }, i) => [hash + '/' + channel, i]))
  if (slots.size !== clip.bindings.length) throw new Error('Duplicate Maker motion binding')
  const first = clip.stream.length + clip.dense.count
  const writes = clip.bindings.map((b) => b.offset < first)
  function include(other: TransformClip) {
    assertOrigin(clip.range, other.range)
    const start = other.stream.length + other.dense.count
    const seen = new Set<number>()
    for (const binding of other.bindings) {
      const { hash, channel, offset } = binding
      const i = slots.get(hash + '/' + channel)
      if (i === undefined || seen.has(i) || clip.bindings[i]!.path !== binding.path)
        throw new Error('Incompatible Maker motion binding')
      seen.add(i)
      if (writes[i]) continue
      if (offset < start) {
        writes[i] = true
        continue
      }
      const initial = clip.bindings[i]!.offset - first
      for (let j = 0; j < (channel === 'rotation' ? 4 : 3); j++) {
        if (clip.constant[initial + j] !== other.constant[offset - start + j]) {
          writes[i] = true
          break
        }
      }
    }
    if (seen.size !== slots.size) throw new Error('Incomplete Maker motion bindings')
  }
  return { include, finish: () => writes.slice() }
}

function stateName(controller: ObjectFields, hash: number) {
  const count = controller.count('m_TOS')
  let name: string | undefined
  for (let i = 0; i < count; i++) {
    const row = 'm_TOS[' + i + '].'
    if (controller.uint(row + 'first') !== hash) continue
    if (name !== undefined) throw new Error('Ambiguous Maker pose name')
    name = controller.text(row + 'second')
  }
  if (!name) throw new Error('Missing Maker pose name')
  return name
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
    const script = await resolveBundleObject(stream, file, 'custom_pose', 49, signal)
    const data = await readObjectFields(stream, file, script.pathId, signal)
    const states = parseMakerMotionIk(data.binaryString('m_Script'))
    const ik = selectMakerMotionIk(states, state.hash, stateName(fields, state.hash))
    const clip = await readTransformClip(stream, file, { ...state, paths: rig.paths }, signal)
    if (
      !state.loop ||
      state.speed <= 0 ||
      clip.bindings.some((b) => !b.path || !rig.present.has(b.hash))
    )
      throw new Error('Unsupported Maker idle animation')
    const channels = makerIdleWrites(clip)
    const visited = new Set([state.clipId])
    for (const ref of fields.links.pointers) {
      if (!/^m_AnimationClips\[\d+\]$/.test(ref.field)) continue
      if (ref.kind === 'null') continue
      if (ref.type !== 'PPtr<AnimationClip>' || ref.kind !== 'local')
        throw new Error('Unsupported Maker pose reference')
      if (visited.has(ref.pathId)) continue
      signal?.throwIfAborted()
      visited.add(ref.pathId)
      const sibling = await readTransformClip(
        stream,
        file,
        { ...state, clipId: ref.pathId, paths: rig.paths },
        signal,
      )
      channels.include(sibling)
    }
    signal?.throwIfAborted()
    return {
      state,
      clip,
      ik: { ...ik, range: data.links.range },
      writes: channels.finish(),
      body: {
        range: rig.range,
        avatarId: rig.avatarId,
        ik: rig.ik,
        dynamics: rig.dynamics,
        neck: rig.neck,
      },
    }
  } finally {
    stream.clearCache()
  }
}

export type MakerIdle = Awaited<ReturnType<typeof readMakerIdle>>
