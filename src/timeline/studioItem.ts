import type { RigNode, UnityHierarchy } from '../assets/rig'
import type { AnimatorState } from '../assets/animator'
import type { TransformClip } from '../assets/animationClip'
import type { StudioItem } from '../formats/studio'
import type { ItemControls } from '../formats/studio/controls'
import type { studioItemBoneCatalog } from '../formats/studio/itemBones'
import type { StudioReference } from '../formats/studio/resolver'
import type { StudioItemDefinition } from '../formats/studio/items'
import type { StudioPackageItem } from '../formats/studio/itemPackages'
import { assertOrigin } from '../io/source'
import { animatorSampler, binary32 } from './animator'
import { studioRotation, type StudioMount } from './studioRig'

/** Select a single prefab in an already resolved bundle. PathIDs are local to this file. */
export function studioItemRig(
  definition: StudioItemDefinition | StudioPackageItem,
  file: {
    readonly bundle: string
    readonly manifest: string
    readonly hierarchy: UnityHierarchy
    readonly member?: StudioPackageItem['member']
  },
  generation: number,
) {
  if (file.bundle !== definition.bundle || file.manifest !== definition.manifest)
    throw new Error('Mismatched Studio item bundle')
  if ('guid' in definition) {
    const { member } = definition
    if (
      !member ||
      !file.member ||
      file.member.ordinal !== member.ordinal ||
      file.member.offset !== member.offset ||
      file.member.record.offset !== member.record.offset
    )
      throw new Error('Mismatched Studio item member')
    assertOrigin(definition.record, file.member.record)
  } else if (file.member) throw new Error('Unexpected Studio item member')
  if (!Number.isSafeInteger(generation) || generation < 0)
    throw new Error('Invalid item generation')
  const { hierarchy } = file
  const roots = hierarchy.roots.filter((id) => hierarchy.nodes.get(id)?.name === definition.asset)
  if (roots.length !== 1)
    throw new Error((roots.length ? 'Ambiguous' : 'Missing') + ' Studio item ' + definition.asset)
  const root = hierarchy.nodes.get(roots[0]!)!
  const itemPaths = new Map<string, bigint | null>()
  const nodes: { node: RigNode; path: string | null }[] = []
  const pending: { node: RigNode; path: string | null }[] = [{ node: root, path: '' }]
  const seen = new Set<bigint>()
  const anchors: bigint[] = []
  let pathBudget = 16 * 1024 * 1024
  while (pending.length) {
    const current = pending.pop()!
    const { node, path } = current
    if (seen.has(node.id)) throw new Error('Repeated Studio item transform')
    seen.add(node.id)
    if (definition.childRoot && node.name === definition.childRoot) anchors.push(node.id)
    if (node !== root) {
      nodes.push(current)
      if (path !== null) itemPaths.set(path, node.id)
    }
    const names = new Set<string>(),
      duplicates = new Set<string>()
    const children = node.children.map((id) => {
      const child = hierarchy.nodes.get(id)
      if (!child || child.parent !== node.id) throw new Error('Disconnected Studio item transform')
      if (names.has(child.name)) duplicates.add(child.name)
      names.add(child.name)
      return child
    })
    for (const child of children.reverse()) {
      const name = child.name
      const next =
        path === null || !name || name.includes('/') ? null : path ? path + '/' + name : name
      if (next !== null) {
        pathBudget -= next.length
        if (pathBudget < 0) throw new Error('Oversized Studio item paths')
        if (duplicates.has(name)) itemPaths.set(next, null)
      }
      pending.push({ node: child, path: duplicates.has(name) ? null : next })
    }
  }
  // FindLoop checks the root before descending in serialized child order.
  // Keep the host fallback for comparison. An unresolved named child must
  // remain available for repair instead of changing its parent in the editor.
  const attachment = definition.childRoot ? (anchors[0] ?? null) : root.id
  const issue =
    anchors.length > 1
      ? 'Multiple child roots, using first in hierarchy'
      : attachment === null
        ? 'Missing child root ' + definition.childRoot
        : null
  return {
    generation,
    definition,
    origin: hierarchy.origin,
    root,
    nodes,
    itemPaths,
    attachment,
    nativeAttachment: attachment ?? root.id,
    issue,
  }
}

/** Assemble the prefab pose before any Animator, item FK or physics changes.
 * The saved object transform replaces the prefab root exactly once. */
export function studioItemBaseBranch(
  object: StudioMount,
  rig: ReturnType<typeof studioItemRig>,
  index: ReadonlyMap<number, StudioItem>,
  references?: ReadonlyMap<number, StudioReference> | null,
) {
  const { address } = object
  const key = address?.objectKey
  const item = key == null ? undefined : index.get(key)
  const { definition } = rig
  const ref = key == null ? undefined : references?.get(key)
  if (
    references === null ||
    ('guid' in definition
      ? !ref || ref.key !== key || ref.guid !== definition.guid || ref.slot !== definition.number
      : !!ref) ||
    !address ||
    address.kind !== 'root' ||
    address.generation !== rig.generation ||
    !item ||
    item.group !== definition.group ||
    item.category !== definition.category ||
    item.number !== definition.number
  )
    throw new Error('Stale Studio item')
  const id = (pathId: bigint) =>
    pathId === rig.root.id ? object.id : object.id + '/item/' + pathId
  const mounts: StudioMount[] = rig.nodes.map(({ node, path }) => ({
    id: id(node.id),
    parent: id(node.parent!),
    position: node.position,
    rotation: node.rotation,
    scale: node.scale,
    ...(path !== null &&
      rig.itemPaths.get(path) === node.id && {
        address: { ...address, kind: 'item' as const, path },
      }),
  }))
  const attachments = new Map<null, string>()
  if (rig.attachment !== null) attachments.set(null, id(rig.attachment))
  return { mounts, attachments, issue: rig.issue, animated: definition.animated, speed: item.speed }
}

interface ItemAnimation {
  readonly state: AnimatorState
  readonly clip: TransformClip
}

/** Studio assigns the saved object transform. A neutral clip root must never
 * erase that placement, and an animated root requires explicit root motion. */
function animate(
  rig: ReturnType<typeof studioItemRig>,
  branch: ReturnType<typeof studioItemBaseBranch>,
  normalizedTime: number,
  { state, clip }: ItemAnimation,
) {
  assertOrigin(rig.origin, state.range)
  if (
    !branch.animated ||
    state.transformId !== rig.root.id ||
    state.gameObjectId !== rig.root.gameObjectId
  )
    throw new Error('Mismatched Studio item Animator')
  const sample = animatorSampler(state, clip, normalizedTime)
  const rate = binary32(branch.speed)
  const animator = {
    normalizedTime,
    speed: branch.speed,
    stateSpeed: state.speed,
    duration: Math.fround(clip.end - clip.start),
  }
  const nodes = new Map(rig.nodes.map(({ node }, i) => [node.id, i]))
  for (const [index, binding] of clip.bindings.entries()) {
    const { path, channel, offset } = binding
    if (state.paths.get(binding.hash) !== path) throw new Error('Stale Studio Avatar binding')
    if (!path) {
      const base = offset - clip.stream.length - clip.dense.count
      const identity = channel === 'scale' ? [1, 1, 1] : [0, 0, 0]
      if (
        base < 0 ||
        identity.some((v, i) => v !== clip.constant[base + i]) ||
        (channel === 'rotation' && Math.abs(clip.constant[base + 3]!) !== 1)
      )
        throw new Error('Unsupported Studio item root animation')
      continue
    }
    const id = rig.itemPaths.get(path)
    const i = id == null ? undefined : nodes.get(id)
    if (i === undefined) throw new Error('Missing or ambiguous Studio animation target ' + path)
    const mount = branch.mounts[i]!
    const axes = { ...mount.animation?.axes }
    const native = { ...mount.animation?.native }
    axes[channel] = (time) => sample(time)[index]!
    native[channel] = {
      animator,
      sample: (phase) => (phase === null ? mount[channel] : sample.normalized(phase)[index]!),
    }
    branch.mounts[i] = { ...mount, animation: { axes, rate, native } }
  }
}

/** ItemFKCtrl registers only named bones in ItemBoneList. The stored dynamic
 * bone request survives FK activation and resumes when the controller stops. */
export function studioItemFKBranch(
  root: StudioMount,
  rig: ReturnType<typeof studioItemRig>,
  scene: {
    readonly itemIndex: ReadonlyMap<number, StudioItem>
    readonly references: ReadonlyMap<number, StudioReference> | null
  },
  controls: ItemControls,
  resolve: ReturnType<typeof studioItemBoneCatalog>,
  animation?: ItemAnimation,
) {
  if (controls.key !== root.address?.objectKey) throw new Error('Stale Studio item controls')
  const base = studioItemBaseBranch(root, rig, scene.itemIndex, scene.references)
  if (animation) animate(rig, base, controls.normalizedTime, animation)
  const registration = resolve(rig.definition)
  const names = new Set(registration?.names)
  const active = names.size > 0 && controls.enabled
  const first = new Map<string, number>()
  for (const [i, { node }] of rig.nodes.entries())
    if (!first.has(node.name)) first.set(node.name, i)
  const issues: { name: string; reason: string }[] = []
  const bindings: { name: string; key: number; mount: string; active: boolean }[] = []
  for (const name of names) {
    const index = first.get(name)
    const target = controls.targets.get(name)
    if (index === undefined || !target) {
      issues.push({
        name,
        reason: index === undefined ? 'Missing item transform' : 'Missing saved item control',
      })
      continue
    }
    const mount = base.mounts[index]!
    base.mounts[index] = {
      ...mount,
      activeFK: active,
      rotation: active ? studioRotation(target.rotation) : mount.rotation,
      localGuide: ['rotation'],
      guideOnly: { position: target.position, scale: target.scale },
    }
    bindings.push({ name, key: target.key, mount: mount.id, active })
  }
  for (const name of controls.targets.keys())
    if (!names.has(name)) issues.push({ name, reason: 'Unregistered item bone' })
  return {
    ...base,
    bindings,
    issues,
    normalizedTime: controls.normalizedTime,
    animationBound: animation !== undefined,
    dynamic: active ? false : controls.dynamic,
  }
}
