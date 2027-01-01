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
export function defaultAnimatorMotion(f: ObjectFields, graph: 'single' | 'selector') {
  function one(field: string) {
    if (f.count(field) !== 1) throw new Error('Expected a single entry at ' + field)
    return field + '[0].data.'
  }
  const layer = one('m_Controller.m_LayerArray')
  const machine = one('m_Controller.m_StateMachineArray')
  const states = machine + 'm_StateConstantArray'
  const count = f.count(states)
  const selected = f.uint(machine + 'm_DefaultState')
  if ((graph === 'single' && count !== 1) || selected >= count)
    throw new Error('Invalid Animator default state at ' + f.links.pathId)
  const state = states + '[' + selected + '].data.'
  const tree = one(state + 'm_BlendTreeConstantArray')
  const node = one(tree + 'm_NodeArray')
  const indices = f.words(state + 'm_BlendTreeConstantIndexArray', 'int')
  if (
    f.uint(layer + 'm_StateMachineIndex') ||
    f.uint(layer + 'm_StateMachineMotionSetIndex') ||
    f.count(layer + 'm_SkeletonMask.data.m_Data') ||
    f.flag(layer + 'm_IKPass') ||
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

function animatorObject(
  source: ByteSource,
  file: SerializedFile,
  id: bigint,
  type: number,
  name: string,
  signal?: AbortSignal,
) {
  const record = file.objects.get(id)
  const t = record && file.types[record.typeIndex]
  if (record?.classId !== type || t?.classId !== type || t.nodes?.[0]?.type !== name)
    throw new Error('Expected ' + name + ' at PathID ' + id)
  return readObjectFields(source, file, id, signal)
}

/** An Animator and Avatar are local to the prefab. A controller assigned
 * by the player may belong to a different serialized file. */
export async function readAnimatorRig(
  source: ByteSource,
  file: SerializedFile,
  gameObjectId: bigint,
  signal?: AbortSignal,
) {
  const owner = await animatorObject(source, file, gameObjectId, 1, 'GameObject', signal)
  const transformId = component(file, owner.links, 4)
  const animatorId = component(file, owner.links, 95)
  const animator = await animatorObject(source, file, animatorId, 95, 'Animator', signal)
  if (reference(animator.links, 'm_GameObject', 'GameObject') !== gameObjectId)
    throw new Error('Mismatched Animator owner at ' + animatorId)
  if (!animator.flag('m_HasTransformHierarchy') || animator.int('m_UpdateMode') !== 0)
    throw new Error('Unsupported Animator transform or update mode at ' + animatorId)
  const avatarId = reference(animator.links, 'm_Avatar', 'Avatar')
  const avatar = await animatorObject(source, file, avatarId, 90, 'Avatar', signal)
  return {
    gameObjectId,
    transformId,
    animatorId,
    avatarId,
    range: animator.links.range,
    enabled: animator.flag('m_Enabled', 'UInt8'),
    paths: avatarPaths(avatar),
    animator,
  }
}

/** Resolve one generic, single-state Animator with an explicit Transform hierarchy.
 * Preserve object identity even when multiple prefabs reuse the same controller. */
export async function readAnimatorState(
  source: ByteSource,
  file: SerializedFile,
  gameObjectId: bigint,
  signal?: AbortSignal,
) {
  const { animator, ...rig } = await readAnimatorRig(source, file, gameObjectId, signal)
  if (animator.flag('m_ApplyRootMotion'))
    throw new Error('Unsupported Animator transform or update mode at ' + rig.animatorId)
  const controllerId = reference(animator.links, 'm_Controller', 'RuntimeAnimatorController')
  const controller = await readAnimatorController(source, file, controllerId, signal)
  const state = defaultAnimatorMotion(controller, 'single')
  if (file.objects.get(state.clipId)?.classId !== 74)
    throw new Error('Expected AnimationClip at ' + state.clipId)
  return { ...rig, controllerId, ...state }
}

export async function readAnimatorController(
  source: ByteSource,
  file: SerializedFile,
  id: bigint,
  signal?: AbortSignal,
) {
  return animatorObject(source, file, id, 91, 'AnimatorController', signal)
}

export type AnimatorState = Awaited<ReturnType<typeof readAnimatorState>>
