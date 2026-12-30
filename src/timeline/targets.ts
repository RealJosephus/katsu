import { SaxesParser } from 'saxes'
import { PackedReader } from '../formats/kk/pack'
import type { StudioObject } from '../formats/studio'
import { routeAidPath, routePointPath } from '../formats/studio/routes'
import { isGlobalScope, type Attributes, type TimelineTrack } from './xml'

type ObjectRef = Pick<StudioObject, 'key' | 'kind'>
type Channel = Pick<TimelineTrack, 'owner' | 'channel' | 'attributes'>

export interface CharacterRig {
  readonly generation: number
  readonly bodyPaths: readonly string[]
  readonly headPaths: readonly string[]
  readonly gazeParents: readonly string[]
  /** Full backing paths without the runtime suffix. Slots are the nine solver
   * effectors followed by four bend goals, independent of Studio save IDs. */
  readonly workSlots: readonly { readonly path: string; readonly slot: number }[]
}

export interface ItemRig {
  readonly generation: number
  /** Paths are relative to the instantiated root. A null value denotes an ambiguous path. */
  readonly itemPaths: ReadonlyMap<string, bigint | null>
}

export interface StudioTargets {
  readonly sceneId: string
  readonly objects: readonly ObjectRef[]
  readonly rigs?: ReadonlyMap<number, CharacterRig | ItemRig>
  readonly constraints?: readonly Attributes[]
}

export interface StudioTarget {
  readonly kind:
    | 'root'
    | 'body'
    | 'head'
    | 'item'
    | 'routeStart'
    | 'work'
    | 'gaze'
    | 'expression'
    | 'physics'
    | 'clock'
    | 'camera'
    | 'global'
    | 'object'
    | 'constraint'
  readonly id: string
  readonly objectKey: number | null
  readonly generation: number | null
  readonly owner: string
  readonly channel: string
  readonly path: string
  readonly slot: number | null
}

type Failure = 'missing' | 'ambiguous' | 'unsupported' | 'invalid'

export type TargetResult =
  | { readonly status: 'bound'; readonly target: StudioTarget }
  | { readonly status: 'unbound'; readonly reason: Failure; readonly message: string }

function failure(reason: Failure, message: string): TargetResult {
  return { status: 'unbound', reason, message }
}

/** Read the independent nodesConstraints plugin, not a similarly named Timeline track. */
export function readConstraintPlugin(record: Uint8Array): readonly Attributes[] {
  if (record.length > 16 * 1024 * 1024) throw new RangeError('Oversized constraint plugin')
  const reader = new PackedReader(record, 0)
  if (reader.array() !== 2 || reader.natural() !== 0)
    throw new Error('Unsupported constraint plugin version')
  let xml: string | undefined
  let fields = 0
  reader.map((key) => {
    if (++fields > 4096) throw new Error('Too many constraint plugin fields')
    if (key === 'constraints') xml = reader.string()
    else reader.skip()
  })
  reader.finish()
  if (xml === undefined) throw new Error('Missing constraints document')
  const parser = new SaxesParser({ xmlns: false })
  const entries: Attributes[] = []
  let depth = 0,
    elements = 0,
    attributes = 0
  parser.on('doctype', () => {
    throw new Error('Unexpected constraint document type')
  })
  parser.on('xmldecl', ({ encoding }) => {
    if (encoding && encoding.toUpperCase() !== 'UTF-8')
      throw new Error('Expected UTF-8 constraints')
  })
  parser.on('attribute', () => {
    if (++attributes > 1_000_000) throw new Error('Too many constraint attributes')
  })
  parser.on('opentag', ({ name, attributes }) => {
    if (++depth > 64 || ++elements > 100_000) throw new Error('Constraint XML limit exceeded')
    if (
      depth === 1 &&
      (name !== 'constraints' ||
        (attributes.version !== '1.2.1' && attributes.version !== '1.2.1.5'))
    )
      throw new Error('Unsupported constraints document')
    if (depth === 2 && name === 'constraint') entries.push(Object.freeze(attributes))
  })
  parser.on('closetag', () => {
    depth--
  })
  parser.write(xml).close()
  return Object.freeze(entries)
}

function indexOf(value: string | undefined) {
  if (value === undefined || !/^(?:0|[1-9]\d{0,9})$/.test(value)) return null
  const n = Number(value)
  return n <= 0x7fffffff ? n : null
}

function count(values: readonly string[]) {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return counts
}

export function indexRig(rig: CharacterRig) {
  if (!Number.isSafeInteger(rig.generation) || rig.generation < 0)
    throw new Error('Invalid character generation')
  const body = count(rig.bodyPaths)
  const head = count(rig.headPaths)
  const gaze = count(rig.gazeParents)
  const work = new Map<string, number | null>()
  const slots = count(rig.workSlots.map((s) => String(s.slot)))
  for (const { path, slot } of rig.workSlots) {
    const name = path.slice(path.lastIndexOf('/') + 1)
    if (!name || !Number.isSafeInteger(slot) || slot < 0) throw new Error('Invalid IK control')
    if (!body.has(path)) continue
    work.set(
      name,
      work.has(name) || slots.get(String(slot)) !== 1 || body.get(path) !== 1 ? null : slot,
    )
  }
  return { generation: rig.generation, body, head, gaze, work }
}

const cameras = new Set([
  'cameraOPos',
  'cameraORot',
  'cameraOZoom',
  'cameraFOV',
  'cameraPos',
  'cameraRot',
])
const expressions = new Set([
  'characterEyes',
  'characterEyesOpen',
  'characterMouth',
  'characterMouthOpen',
  'blush',
])
const guides = new Set(['guideObjectPos', 'guideObjectRot', 'guideObjectScale'])
const bones = new Set(['bonePos', 'boneRot', 'boneScale'])

/** Resolve source references independently of tree order, display names and the current selection. */
export function studioTargets(input: StudioTargets) {
  const { sceneId } = input
  if (!sceneId) throw new Error('Missing scene identity')
  const objects = input.objects
    .map(({ key, kind }) => ({ key, kind }))
    .sort((a, b) => a.key - b.key)
  const rigs = new Map<number, ReturnType<typeof indexRig>>()
  const items = new Map<number, ItemRig>()
  for (const [i, object] of objects.entries()) {
    if (!Number.isSafeInteger(object.key) || object.key < 0 || object.key === objects[i - 1]?.key)
      throw new Error('Invalid or ambiguous Studio object key')
    const rig = input.rigs?.get(object.key)
    if (rig && object.kind === 0 && 'bodyPaths' in rig) rigs.set(object.key, indexRig(rig))
    if (rig && object.kind === 1 && 'itemPaths' in rig) {
      if (!Number.isSafeInteger(rig.generation) || rig.generation < 0)
        throw new Error('Invalid item generation')
      items.set(object.key, rig)
    }
  }

  function bound(
    owner: string,
    channel: string,
    kind: StudioTarget['kind'],
    object?: ObjectRef,
    path = '',
    slot: number | null = null,
  ): TargetResult {
    const objectKey = object?.key ?? null
    const generation = object
      ? (rigs.get(object.key)?.generation ?? items.get(object.key)?.generation ?? null)
      : null
    // A replacement changes the backing generation, not the logical control.
    const id = JSON.stringify([sceneId, objectKey, owner, channel, kind, path])
    return {
      status: 'bound',
      target: { id, objectKey, generation, owner, channel, kind, path, slot },
    }
  }

  function transform(
    owner: string,
    channel: string,
    object: ObjectRef,
    path: string | undefined,
  ): TargetResult {
    if (path === undefined) return failure('missing', 'Missing target path')
    if (path === '')
      return owner === 'KKPE'
        ? failure('missing', 'Missing plugin bone path')
        : bound(owner, channel, 'root', object)
    const missing = () => failure('missing', 'Missing target ' + path)
    const ambiguous = () => failure('ambiguous', 'Ambiguous target ' + path)
    if (object.kind === 4 && (owner === 'NodesConstraints' || owner === 'Timeline')) {
      if (path !== routePointPath && path !== routeAidPath) return missing()
      return bound(owner, channel, 'routeStart', object, path)
    }
    const item = items.get(object.key)
    if (item && (owner === 'NodesConstraints' || owner === 'Timeline')) {
      const id = item.itemPaths.get(path)
      if (id === undefined) return missing()
      if (id === null) return ambiguous()
      return bound(owner, channel, 'item', object, path)
    }
    const rig = rigs.get(object.key)
    if (!rig) return failure('missing', 'No matching rig for object ' + object.key)
    if (owner !== 'KKPE' && path.endsWith('(work)')) {
      const name = path.slice(0, -6)
      const slot = rig.work.get(name)
      if (slot === undefined) return missing()
      if (slot === null) return ambiguous()
      return bound(owner, channel, 'work', object, path, slot)
    }
    const suffix = '/Look At Target'
    if (owner !== 'KKPE' && path.endsWith(suffix)) {
      const parent = path.slice(0, -suffix.length)
      if (!rig.gaze.has(parent) || !rig.body.has(parent)) return missing()
      if (rig.gaze.get(parent) !== 1 || rig.body.get(parent) !== 1) return ambiguous()
      return bound(owner, channel, 'gaze', object, path)
    }
    const body = rig.body.get(path) ?? 0
    const head = rig.head.get(path) ?? 0
    if (body + head > 1) return ambiguous()
    if (body === 1) return bound(owner, channel, 'body', object, path)
    if (head === 1 && owner !== 'Timeline') return bound(owner, channel, 'head', object, path)
    return missing()
  }

  function endpoint(attributes: Attributes, role: 'parent' | 'child'): TargetResult {
    const index = indexOf(attributes[role + 'ObjectIndex'])
    const object = index === null ? undefined : objects[index]
    if (!object) return failure('missing', 'Invalid constraint ' + role + ' object')
    return transform('NodesConstraints', role, object, attributes[role + 'Path'])
  }

  const constraints = (input.constraints ?? []).map((attributes) => ({
    loadId: indexOf(attributes.uniqueLoadId),
    parent: endpoint(attributes, 'parent'),
    child: endpoint(attributes, 'child'),
    attributes,
  }))
  const byLoadId = new Map<number, (typeof constraints)[number] | null>()
  for (const constraint of constraints) {
    const id = constraint.loadId
    if (id !== null) byLoadId.set(id, byLoadId.has(id) ? null : constraint)
  }

  function resolve({ owner, channel, attributes }: Channel): TargetResult {
    const { objectIndex, guideObjectPath, parameter } = attributes
    if (owner === 'NodesConstraints' && channel === 'constraintEnabled') {
      const id = indexOf(parameter)
      if (id === null || objectIndex !== undefined || guideObjectPath !== undefined)
        return failure('invalid', 'Invalid constraint reference')
      const row = byLoadId.get(id)
      if (row === null) return failure('ambiguous', 'Duplicate constraint load ID ' + id)
      if (!row) return failure('missing', 'Missing constraint ' + id)
      if (row.parent.status === 'unbound') return row.parent
      if (row.child.status === 'unbound') return row.child
      return bound(owner, channel, 'constraint', undefined, String(id))
    }
    if (owner === 'Timeline' && (channel === 'timeScale' || cameras.has(channel))) {
      if (!isGlobalScope(attributes))
        return failure('invalid', 'Unexpected object on a global track')
      return bound(owner, channel, channel === 'timeScale' ? 'global' : 'camera')
    }
    const index = indexOf(objectIndex)
    if (index === null) return failure('invalid', 'Invalid or missing object index')
    const object = objects[index]
    if (!object) return failure('missing', 'Missing object at index ' + index)
    if (owner === 'Timeline' && guides.has(channel) && parameter !== undefined)
      return failure('invalid', 'Unexpected guide parameter')
    if (owner === 'KKPE' && bones.has(channel) && guideObjectPath !== undefined)
      return failure('invalid', 'Unexpected plugin guide path')
    if (owner === 'Timeline' && guides.has(channel))
      return transform(owner, channel, object, guideObjectPath)
    if (owner === 'KKPE' && bones.has(channel)) return transform(owner, channel, object, parameter)
    if (owner === 'Timeline' && channel === 'objectEnabled')
      return bound(owner, channel, 'object', object)
    if (owner === 'Timeline' && channel === 'itemAlpha' && object.kind === 1)
      return bound(owner, channel, 'object', object)
    if (
      owner === 'Timeline' &&
      channel === 'objectAnimationSpeed' &&
      (object.kind === 0 || object.kind === 1)
    )
      return bound(owner, channel, 'clock', object)
    if (object.kind === 0) {
      if (owner === 'Timeline' && expressions.has(channel))
        return bound(owner, channel, 'expression', object)
      if (owner === 'KKPE' && /^(left|right)Boob(Enabled|Gravity|Force)$/.test(channel))
        return bound(owner, channel, 'physics', object)
    }
    return failure('unsupported', 'Unsupported target for ' + owner + ' / ' + channel)
  }

  return { constraints, resolve }
}
