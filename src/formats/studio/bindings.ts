import { decode, encode } from '@msgpack/msgpack'
import {
  copyRef,
  snapshot as snapshotPackage,
  type AssetPackage,
  type AssetRef,
} from '../../assets/records'
import { AssetIndex } from '../../assets'
import { inspectBindings, type TrackRef } from '../../assets/bindings'
import { PackedReader } from '../kk/pack'
import type { StudioScene } from './index'

export const bindingPlugin = 'io.github.realjosephus.katsu.bindings'
export const maxBindingBytes = 4 * 1024 * 1024

interface Actor {
  readonly id: string
  readonly node: number
  readonly name: string
}

export interface BindingData {
  readonly actors: readonly Actor[]
  readonly tracks: readonly (TrackRef & { readonly node?: number })[]
  readonly choices: readonly AssetRef[]
  readonly sources: readonly AssetPackage[]
}

export interface SceneBindings extends BindingData {
  readonly assignments: readonly number[]
  readonly offset: number
}

function identity(value: string) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0'))
    throw new Error('Empty or invalid binding identity')
}

function validate(data: BindingData, assignments: readonly number[], scene: StudioScene) {
  const { actors, tracks, choices, sources } = data
  if (
    ![actors, tracks, choices, sources].every(Array.isArray) ||
    !actors.length ||
    !choices.length ||
    actors.length !== assignments.length ||
    actors.length > 10000 ||
    tracks.length > 100000 ||
    choices.length > 10000 ||
    sources.length > 10000
  )
    throw new Error('Invalid binding table size')
  const nodes = new Map(scene.objects.map((object) => [object.key, object]))
  const used = new Set<number>()
  function attach(key: number) {
    if (nodes.get(key)?.kind !== 3 || used.has(key))
      throw new Error('Missing or reused Studio folder ' + key)
    used.add(key)
  }
  const catalog = new AssetIndex()
  const tokens = new Set<string>()
  for (const entry of sources) {
    const source = snapshotPackage(entry)
    if (!source.digest || tokens.has(source.token))
      throw new Error('Duplicate or unpinned binding source')
    tokens.add(source.token)
    catalog.upsert(source)
  }
  function pinned(ref: AssetRef) {
    copyRef(ref)
    if (!ref.path || !ref.version || !ref.digest || catalog.resolve(ref).status !== 'resolved')
      throw new Error('Expected a unique relative reference with a version and digest')
  }
  for (const choice of choices) {
    pinned(choice)
    if (choice.kind !== 'character' && choice.kind !== 'model')
      throw new Error('Expected a character or model source')
  }
  for (const source of sources)
    for (const entry of source.entries) entry.dependencies?.forEach(pinned)
  const ids = new Set<string>()
  for (const [i, actor] of actors.entries()) {
    identity(actor.id)
    identity(actor.name)
    if (ids.has(actor.id)) throw new Error('Duplicate actor ' + actor.id)
    ids.add(actor.id)
    attach(actor.node)
    const choice = assignments[i]!
    if (!Number.isInteger(choice) || !choices[choice])
      throw new Error('Unknown source slot for ' + actor.id)
  }
  const trackIds = new Set<string>()
  for (const track of tracks) {
    identity(track.id)
    identity(track.channel)
    if (
      !ids.has(track.actorId) ||
      trackIds.has(track.id) ||
      !['work', 'gaze', 'bone', 'root'].includes(track.kind) ||
      typeof track.path !== 'string' ||
      (track.kind === 'root') !== (track.path === '')
    )
      throw new Error('Invalid binding track ' + track.id)
    trackIds.add(track.id)
    if (track.node !== undefined) attach(track.node)
    if (track.resource) pinned(track.resource)
  }
}

function byteString(record: Uint8Array, reader: PackedReader) {
  const start = reader.offset
  const tag = record[start]!
  if (tag < 0xc4 || tag > 0xc6) throw new Error('Expected a binary binding field')
  reader.skip()
  const offset = start + 1 + (1 << (tag - 0xc4))
  return { offset, bytes: record.subarray(offset, reader.offset) }
}

/** The node table references native dicKeys. A reassignment patches a single uint32 slot. */
export function readBindings(record: Uint8Array, base: number, scene: StudioScene): SceneBindings {
  if (record.length > maxBindingBytes) throw new Error('Oversized binding record')
  const reader = new PackedReader(record, 0)
  if (reader.array() !== 2 || reader.natural() !== 1)
    throw new Error('Unsupported binding plugin version')
  let payload: Uint8Array | undefined
  let slots: ReturnType<typeof byteString> | undefined
  reader.map((key) => {
    if (key === 'bindings') payload = byteString(record, reader).bytes
    else if (key === 'assignments') slots = byteString(record, reader)
    else reader.skip()
  })
  reader.finish()
  if (
    !payload ||
    !slots ||
    !slots.bytes.length ||
    slots.bytes.length > 40000 ||
    slots.bytes.length % 4
  )
    throw new Error('Incomplete binding record')
  const content = new PackedReader(payload, 0)
  content.skip()
  content.finish()
  const data = decode(payload, {
    maxArrayLength: 100000,
    maxMapLength: 10000,
    maxStrLength: 65536,
  }) as BindingData
  // Only accept the canonical v1 payload. A decoder might have overwritten duplicate keys.
  const canonical = encode(data)
  if (canonical.length !== payload.length || canonical.some((b, i) => b !== payload![i]))
    throw new Error('Non-canonical binding table')
  const view = new DataView(slots.bytes.buffer, slots.bytes.byteOffset, slots.bytes.length)
  const assignments = Array.from({ length: view.byteLength / 4 }, (_, i) =>
    view.getUint32(i * 4, true),
  )
  validate(data, assignments, scene)
  return { ...data, assignments, offset: base + slots.offset }
}

export function encodeBindings(
  scene: StudioScene,
  data: BindingData,
  assignments: readonly number[],
) {
  validate(data, assignments, scene)
  const bytes = new Uint8Array(assignments.length * 4)
  const view = new DataView(bytes.buffer)
  assignments.forEach((value, i) => view.setUint32(i * 4, value, true))
  const result = encode([1, { bindings: encode(data), assignments: bytes }])
  readBindings(result, 0, scene)
  return result
}

export function resolveCast(
  data: SceneBindings,
  index: AssetIndex,
  assignments = data.assignments,
) {
  if (assignments.length !== data.actors.length) throw new Error('Incomplete cast')
  const actors = data.actors.map((actor, i) => {
    const asset = data.choices[assignments[i]!]
    if (!asset) throw new Error('Unknown cast source')
    return { ...actor, asset }
  })
  return { actors, ...inspectBindings(index, actors, data.tracks) }
}
