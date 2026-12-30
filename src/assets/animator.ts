import type { ByteSource } from '../io/source'
import { readObjectFields, type ObjectFields } from './objectFields'
import type { ObjectLinks } from './objectLinks'
import type { SerializedFile } from './serialized'

function reference(owner: ObjectLinks, field: string, type: string) {
  const links = owner.pointers.filter((p) => p.field === field)
  const p = links[0]
  if (links.length !== 1 || p?.kind !== 'local' || p.type !== 'PPtr<' + type + '>')
    throw new Error('Expected a local ' + type + ' at ' + owner.pathId + '.' + field)
  return p.pathId
}

function component(file: SerializedFile, owner: ObjectLinks, type: number) {
  const matches = owner.pointers.filter(
    (p) =>
      p.kind === 'local' &&
      p.type === 'PPtr<Component>' &&
      /^m_Component\[\d+\]\.component$/.test(p.field) &&
      file.objects.get(p.pathId)?.classId === type,
  )
  if (matches.length !== 1)
    throw new Error('Missing or ambiguous component ' + type + ' on ' + owner.pathId)
  return matches[0]!.pathId
}

// Do not infer the motion from a controller's first clip or an asset name.
function singleState(f: ObjectFields) {
  function one(field: string) {
    if (f.count(field) !== 1) throw new Error('Expected a single entry at ' + field)
    return field + '[0].data.'
  }
  const layer = one('m_Controller.m_LayerArray')
  const machine = one('m_Controller.m_StateMachineArray')
  const state = one(machine + 'm_StateConstantArray')
  const tree = one(state + 'm_BlendTreeConstantArray')
  const node = one(tree + 'm_NodeArray')
  const indices = f.words(state + 'm_BlendTreeConstantIndexArray', 'int')
  if (
    f.uint(layer + 'm_StateMachineIndex') ||
    f.uint(layer + 'm_StateMachineMotionSetIndex') ||
    f.count(layer + 'm_SkeletonMask.data.m_Data') ||
    f.flag(layer + 'm_IKPass') ||
    f.uint(machine + 'm_DefaultState') ||
    f.uint(machine + 'm_MotionSetCount') !== 1 ||
    f.count(machine + 'm_AnyStateTransitionConstantArray') ||
    f.count(state + 'm_TransitionConstantArray') ||
    indices.length !== 1 ||
    indices[0] !== 0 ||
    f.count(node + 'm_ChildIndices') ||
    f.uint(state + 'm_SpeedParamID') ||
    f.uint(state + 'm_MirrorParamID') ||
    f.uint(state + 'm_CycleOffsetParamID') ||
    f.flag(state + 'm_IKOnFeet') ||
    f.flag(state + 'm_Mirror') ||
    f.flag(node + 'm_Mirror') ||
    f.float(state + 'm_CycleOffset') ||
    f.float(node + 'm_CycleOffset') ||
    f.float(node + 'm_Duration') !== 1
  )
    throw new Error('Unsupported Animator state graph at ' + f.links.pathId)
  const index = f.uint(node + 'm_ClipID')
  if (index >= f.count('m_AnimationClips')) throw new Error('Invalid Animator clip index ' + index)
  return {
    hash: f.uint(state + 'm_NameID'),
    speed: f.float(state + 'm_Speed'),
    loop: f.flag(state + 'm_Loop'),
    clipId: reference(f.links, 'm_AnimationClips[' + index + ']', 'AnimationClip'),
    index,
  }
}

function avatarPaths(f: ObjectFields) {
  const paths = new Map<number, string>()
  const count = f.count('m_TOS')
  for (let i = 0; i < count; i++) {
    const row = 'm_TOS[' + i + '].'
    const id = f.uint(row + 'first')
    if (paths.has(id)) throw new Error('Ambiguous Avatar path ' + id)
    const path = f.text(row + 'second')
    if ((id === 0) !== (path === '')) throw new Error('Invalid Avatar root path')
    paths.set(id, path)
  }
  return paths
}

/** Resolve one generic, single-state Animator with an explicit Transform hierarchy.
 * Preserve object identity even when multiple prefabs reuse the same controller. */
export async function readAnimatorState(
  source: ByteSource,
  file: SerializedFile,
  gameObjectId: bigint,
  signal?: AbortSignal,
) {
  function object(id: bigint, type: number, name: string) {
    const record = file.objects.get(id)
    const t = record && file.types[record.typeIndex]
    if (record?.classId !== type || t?.classId !== type || t.nodes?.[0]?.type !== name)
      throw new Error('Expected ' + name + ' at PathID ' + id)
    return readObjectFields(source, file, id, signal)
  }
  const owner = await object(gameObjectId, 1, 'GameObject')
  const transformId = component(file, owner.links, 4)
  const animatorId = component(file, owner.links, 95)
  const animator = await object(animatorId, 95, 'Animator')
  if (reference(animator.links, 'm_GameObject', 'GameObject') !== gameObjectId)
    throw new Error('Mismatched Animator owner at ' + animatorId)
  if (
    animator.flag('m_ApplyRootMotion') ||
    !animator.flag('m_HasTransformHierarchy') ||
    animator.int('m_UpdateMode') !== 0
  )
    throw new Error('Unsupported Animator transform or update mode at ' + animatorId)
  const controllerId = reference(animator.links, 'm_Controller', 'RuntimeAnimatorController')
  const avatarId = reference(animator.links, 'm_Avatar', 'Avatar')
  const controller = await object(controllerId, 91, 'AnimatorController')
  const state = singleState(controller)
  const avatar = await object(avatarId, 90, 'Avatar')
  if (file.objects.get(state.clipId)?.classId !== 74)
    throw new Error('Expected AnimationClip at ' + state.clipId)
  return {
    gameObjectId,
    transformId,
    animatorId,
    controllerId,
    avatarId,
    range: animator.links.range,
    enabled: animator.flag('m_Enabled', 'UInt8'),
    paths: avatarPaths(avatar),
    ...state,
  }
}

export type AnimatorState = Awaited<ReturnType<typeof readAnimatorState>>
