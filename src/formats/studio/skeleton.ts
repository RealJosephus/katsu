import { readObjectLinks, type ObjectLinks } from '../../assets/objectLinks'
import { createRigReader, type UnityHierarchy } from '../../assets/rig'
import type { SerializedFile } from '../../assets/serialized'
import type { TransformNode } from '../../assets/transforms'
import { assertOrigin, type ByteSource, type Origin } from '../../io/source'

export interface StudioBone extends TransformNode {
  readonly path: string
  readonly part: 'body' | 'head' | 'gaze'
}

export interface StudioSkeleton {
  readonly origin: Origin
  /** Head parentage is resolved here. The serialized hierarchy remains unchanged. */
  readonly nodes: ReadonlyMap<bigint, StudioBone>
  readonly gaze: bigint
  readonly work: readonly bigint[]
}

function unique<T>(items: readonly T[], label: string) {
  if (items.length !== 1) throw new Error('Missing or ambiguous Studio ' + label)
  return items[0]!
}

function root(tree: UnityHierarchy, name: string) {
  const id = unique(
    tree.roots.filter((id) => tree.nodes.get(id)?.name === name),
    name,
  )
  return tree.nodes.get(id)!
}

function reference(record: ObjectLinks, field: string, type: string) {
  const pointer = unique(
    record.pointers.filter((p) => p.field === field),
    field,
  )
  if (pointer.kind !== 'local' || pointer.type !== 'PPtr<' + type + '>')
    throw new Error('Invalid Studio reference ' + field)
  return pointer.pathId
}

function components(owner: ObjectLinks) {
  return new Set(
    owner.pointers
      .filter((p) => p.kind === 'local' && /^m_Component\[\d+\]\.component$/.test(p.field))
      .map((p) => p.pathId),
  )
}

/** Join the two high-detail base prefabs using their local component references. */
export function assembleStudioSkeleton(
  tree: UnityHierarchy,
  owner: ObjectLinks,
  setup: ObjectLinks,
  solver: ObjectLinks,
): StudioSkeleton {
  const body = root(tree, 'p_cf_body_bone')
  const head = root(tree, 'p_cf_head_bone')
  assertOrigin(tree.origin, owner.range)
  const attached = components(owner)
  for (const record of [setup, solver]) {
    assertOrigin(tree.origin, record.range)
    if (
      owner.pathId !== body.gameObjectId ||
      !attached.has(record.pathId) ||
      reference(record, 'm_GameObject', 'GameObject') !== owner.pathId
    )
      throw new Error('Mismatched Studio body component')
  }
  if (
    setup.pathId === solver.pathId ||
    reference(setup, '_fullBodyIK', '$FullBodyBipedIK') !== solver.pathId
  )
    throw new Error('Mismatched Studio solver')
  const gaze = reference(setup, '_lookAtTarget', '$Transform')
  const work = Array.from({ length: 13 }, (_, slot) =>
    reference(
      solver,
      slot < 9
        ? 'solver.effectors[' + slot + '].target'
        : 'solver.chain[' + (slot - 8) + '].bendConstraint.bendGoal',
      '$Transform',
    ),
  )
  if (new Set([gaze, ...work]).size !== 14) throw new Error('Repeated Studio control reference')

  const nodes = new Map<bigint, StudioBone>()
  let length = 0
  function mount(id: bigint, parent: bigint | null, part: 'body' | 'head') {
    const stack = [{ id, parent }]
    while (stack.length) {
      const current = stack.pop()!
      const node = tree.nodes.get(current.id)
      if (!node || nodes.has(current.id)) throw new Error('Invalid Studio hierarchy')
      if (!node.name || node.name.includes('/')) throw new Error('Invalid Studio bone name')
      const prefix = current.parent === null ? 'BodyTop' : nodes.get(current.parent)!.path
      const path = prefix + '/' + node.name
      length += path.length
      if (path.length > 8192 || length > 16 * 1024 * 1024)
        throw new Error('Studio path budget exceeded')
      const { id, name, position, rotation, scale } = node
      nodes.set(id, {
        id,
        name,
        position,
        rotation,
        scale,
        parent: current.parent,
        path,
        part: id === gaze ? 'gaze' : part,
      })
      for (const child of node.children.toReversed()) stack.push({ id: child, parent: id })
    }
  }
  mount(body.id, null, 'body')
  const target = nodes.get(gaze)
  if (
    target?.name !== 'Look At Target' ||
    target.parent === null ||
    nodes.get(target.parent)?.name !== 'cf_j_head'
  )
    throw new Error('Invalid Studio gaze attachment')
  if ([...nodes.values()].some((node) => node.id !== gaze && node.path === target.path))
    throw new Error('Ambiguous Studio gaze attachment')
  for (const id of work)
    if (nodes.get(id)?.part !== 'body') throw new Error('Invalid Studio work attachment')
  const joint = unique(
    [...nodes.values()].filter((node) => node.name === 'cf_s_head'),
    'head attachment',
  )
  mount(head.id, joint.id, 'head')
  return { origin: tree.origin, nodes, gaze, work }
}

export async function readStudioSkeleton(
  source: ByteSource,
  file: SerializedFile,
  signal?: AbortSignal,
) {
  const tree = await createRigReader(source, file).hierarchy(signal)
  const body = root(tree, 'p_cf_body_bone')
  const owner = await readObjectLinks(source, file, body.gameObjectId, signal)
  const records = components(owner)
  const candidates = [...records].filter((id) => {
    const row = file.objects.get(id)
    return (
      row?.classId === 114 &&
      file.types[row.typeIndex]?.nodes?.some((n) => n.level === 1 && n.name === '_fullBodyIK')
    )
  })
  const setup = await readObjectLinks(source, file, unique(candidates, 'preparation'), signal)
  const id = reference(setup, '_fullBodyIK', '$FullBodyBipedIK')
  if (!records.has(id) || file.objects.get(id)?.classId !== 114)
    throw new Error('Missing Studio solver component')
  const solver = await readObjectLinks(source, file, id, signal)
  return assembleStudioSkeleton(tree, owner, setup, solver)
}
