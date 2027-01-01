import type { Snapshot } from '../io/patch'
import type { LookBinding } from '../formats/kk/tracking'
import type { Span } from '../io/source'
import type { ZipEntry } from '../assets/zip'
import type { UnityDirectory } from '../assets/unity'
import type { ZipManifest } from '../assets/manifest'
import type { Timeline, TimelineTrack } from '../timeline'
import type { SceneBindings } from '../formats/studio/bindings'
import type { StudioRouteSession } from '../formats/studio/extension'
import { History } from './history'
import type { Avatar } from '../formats/vrm/avatar'
import { validName } from '../formats/vrm'
import { modelName } from '../formats/pmx/names'
import type { ModelOverview } from './pmx'
import { isGarmentPattern } from '../formats/kk/garmentPatterns'

export type Format =
  'vmd' | 'pmx' | 'card' | 'vrma' | 'vrm' | 'outfit' | 'studio' | 'timeline' | 'zip' | 'unity'
export type ArchiveMember = Pick<
  ZipEntry,
  | 'name'
  | 'method'
  | 'size'
  | 'packedSize'
  | 'checksum'
  | 'issue'
  | 'directory'
  | 'localOffset'
  | 'record'
>
export type Value = number | string
export interface Field {
  readonly id: string
  readonly label: string
  readonly value: Value
  readonly offset: number
  readonly encoding?: 'f32le' | 'f32be' | 'bool' | 'u32le' | 'fixint' | 'garmentPattern'
  readonly tongueOffset?: number
  readonly look?: LookBinding
  readonly unit?: 'degrees' | 'weight' | 'flag' | 'scale'
  readonly choices?: readonly string[]
  readonly allowEmpty?: boolean
}
export interface TrackLink {
  readonly id: string
  readonly channel: string
  readonly source: string
  readonly keys: number
  readonly bound: boolean
  readonly target: string
}
export interface Asset {
  readonly source: Snapshot
  readonly name: string
  readonly format: Format
  readonly version: string
  readonly fields: readonly Field[]
  readonly sections: readonly string[]
  readonly makerSex?: 0 | 1
  readonly coordinateType?: number
  readonly eyesShaking?: boolean
  readonly timeScales?: readonly TimelineTrack[]
  readonly timelineRoot?: Timeline['root']
  readonly cast?: SceneBindings
  readonly inspection?: {
    readonly range: Span
    readonly bytes: Uint8Array<ArrayBuffer>
    readonly digest: string
  }
  readonly trackLinks?: readonly TrackLink[]
  readonly members?: readonly ArchiveMember[]
  readonly manifest?: ZipManifest
  readonly bundle?: UnityDirectory
  readonly avatar?: Avatar
  readonly pmx?: ModelOverview
}
export interface Edit {
  readonly field: string
  readonly value: Value
}
export interface Instance {
  readonly id: string
  readonly name: string
  readonly asset: Asset
  /** Original scene before the first structural route revision. */
  readonly routeBase?: Snapshot
  readonly routeSession?: StudioRouteSession
  /** Ordered by last write, including explicit writes back to the original value. */
  readonly writes: readonly Edit[]
}

export function checkedValue(format: Format, value: Value, field?: Field): Value {
  if (format === 'vrm') return validName(value, field?.allowEmpty === true)
  if (format === 'pmx') return modelName(value)
  if (format === 'outfit') {
    if (typeof value !== 'string') throw new Error('Expected an outfit name')
    return value
  }
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error('Enter a finite number.')
  if (field?.encoding === 'garmentPattern') {
    if (format !== 'card' || !isGarmentPattern(value))
      throw new RangeError('Choose a supported garment pattern ID.')
    return value === 0 ? 0 : value
  }
  if (field?.choices) {
    if (!Number.isInteger(value) || value < 0 || value >= field.choices.length)
      throw new RangeError(
        field.encoding === 'fixint'
          ? 'Choose an available option.'
          : 'Choose an available source slot.',
      )
    return value === 0 ? 0 : value
  }
  if (format === 'vmd') {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff)
      throw new RangeError('The VMD angle must be an unsigned 32-bit integer.')
    return value === 0 ? 0 : value
  }
  if (field?.unit === 'flag') {
    if (value !== 0 && value !== 1) throw new RangeError('Enter 0 for off or 1 for on.')
    return Number(Boolean(value))
  }
  if ((format === 'vrma' || field?.unit === 'weight') && (value < 0 || value > 1))
    throw new RangeError('Enter an expression weight from 0 to 1.')
  const stored = Math.fround(value)
  if (!Number.isFinite(stored) || (value !== 0 && stored === 0))
    throw new RangeError('Value exceeds float32 range.')
  return field?.unit === 'scale' ? value : stored
}

// Field offsets belong to an immutable asset. A replacement or structural
// revision gets its own index, even when the field names are unchanged.
const fieldsByAsset = new WeakMap<Asset, ReadonlyMap<string, Field>>()

export function fieldIndex(asset: Asset): ReadonlyMap<string, Field> {
  let index = fieldsByAsset.get(asset)
  if (!index) {
    index = new Map(asset.fields.map((field) => [field.id, field]))
    fieldsByAsset.set(asset, index)
  }
  return index
}

function commandFields(asset: Asset) {
  const fields = fieldIndex(asset)
  const seen = new Set<string>()
  return (id: string) => {
    const field = fields.get(id)
    if (!field || seen.has(id)) throw new Error('Unknown or duplicate field ' + id)
    seen.add(id)
    return field
  }
}

// Keep one lookup per asset, even across a long undo history. Duplicates
// share the ordered writes until either instance edits a field.
const lastWrites = new WeakMap<
  Asset,
  { writes: readonly Edit[]; values: ReadonlyMap<string, Value> }
>()

function writtenValues({ asset, writes }: Instance) {
  const prior = lastWrites.get(asset)
  if (prior?.writes === writes) return prior.values
  const values = new Map<string, Value>()
  for (const { field, value } of writes) values.set(field, value)
  lastWrites.set(asset, { writes, values })
  return values
}

export function currentValue(item: Instance, field: Field) {
  if (!item.writes.length) return field.value
  return writtenValues(item).get(field.id) ?? field.value
}

export function changes(item: Instance) {
  if (!item.writes.length) return []
  const values = writtenValues(item)
  return item.asset.fields
    .filter((field) => values.has(field.id) && !Object.is(values.get(field.id), field.value))
    .map((field) => ({ field: field.id, value: values.get(field.id)! }))
}

interface State {
  readonly items: readonly Instance[]
  readonly focus: string | null
}
interface Intent {
  readonly scene: number
  readonly revision: number
  readonly selected: string | null
  readonly sequence: number
}
interface Gesture {
  readonly intent: Intent
  readonly field: Field
  readonly value: Value
}

export class Workspace {
  #history = new History<State>({ items: [], focus: null })
  #scene = 0
  #sequence = 0
  #selection: string | null = null
  #gesture: Gesture | undefined
  #observers = new Set<() => void>()
  #version = 0

  /** Unlike a history revision, the view changes on selection and during
   * previews. Its version stays monotonic when a document is cleared. */
  readonly viewVersion = () => this.#version
  readonly subscribe = (observer: () => void) => {
    this.#observers.add(observer)
    return () => {
      this.#observers.delete(observer)
    }
  }
  private publish() {
    this.#version++
    for (const observer of [...this.#observers]) observer()
  }

  get items() {
    return this.#history.current.items
  }
  get selected() {
    return this.items.find((item) => item.id === this.#selection)
  }
  get preview() {
    return this.#gesture
  }
  get canUndo() {
    return this.#history.canUndo
  }
  get canRedo() {
    return this.#history.canRedo
  }
  get revision() {
    return this.#history.revision
  }

  capture(): Intent {
    return {
      scene: this.#scene,
      revision: this.revision,
      selected: this.#selection,
      sequence: this.#sequence,
    }
  }

  accepts(intent: Intent) {
    return (
      intent.scene === this.#scene &&
      intent.revision === this.revision &&
      intent.selected === this.#selection &&
      intent.sequence === this.#sequence
    )
  }

  private assertCurrent(intent: Intent) {
    if (!this.accepts(intent))
      throw new Error('The active document changed. Retry with the intended selection.')
  }
  private commit(items: readonly Instance[], focus: string) {
    this.#gesture = undefined
    this.#history.commit({ items, focus })
    this.#selection = focus
    this.publish()
  }
  private update(next: Instance) {
    this.commit(
      this.items.map((item) => (item.id === next.id ? next : item)),
      next.id,
    )
  }
  add(assets: readonly Asset[], intent = this.capture()) {
    this.assertCurrent(intent)
    const instances = assets.map((asset) => ({
      id: crypto.randomUUID(),
      asset,
      name: asset.name,
      writes: [],
    }))
    if (instances.length) this.commit([...this.items, ...instances], instances[0]!.id)
  }
  duplicate() {
    const item = this.selected
    if (!item) throw new Error('Select an instance to duplicate.')
    const copy = { ...item, id: crypto.randomUUID() }
    this.commit([...this.items, copy], copy.id)
  }
  select(id: string) {
    if (!this.items.some((item) => item.id === id)) throw new Error('Unknown instance')
    if (id === this.#selection) return
    this.#gesture = undefined
    this.#sequence++
    this.#selection = id
    this.publish()
  }
  rename(name: string) {
    const item = this.selected
    if (!item || !name.trim()) throw new Error('Enter an instance name.')
    if (item.name !== name.trim()) this.update({ ...item, name: name.trim() })
  }
  replace(asset: Asset, intent: Intent, initial: readonly Edit[] = []) {
    this.prepareReplacement(asset, intent, initial).commit()
  }

  /** Resolve offsets and normalize ordered edits against the new source
   * before building any resources that depend on the effective values. */
  prepareReplacement(asset: Asset, intent: Intent, initial: readonly Edit[] = []) {
    this.assertCurrent(intent)
    const item = this.selected
    if (!item || item.asset.format !== asset.format)
      throw new Error('Choose a source of the same format.')
    const resolve = commandFields(asset)
    const writes = initial.map(({ field, value }) => {
      return { field, value: checkedValue(asset.format, value, resolve(field)) }
    })
    const selected: Instance = { id: item.id, name: item.name, asset, writes }
    return {
      selected,
      commit: () => {
        this.assertCurrent(intent)
        this.update(selected)
      },
    }
  }

  /** A verified route revision can move field offsets but cannot replace
   * the document, change its field values, or discard pending scalar edits. */
  commitStudioRoutes(asset: Asset, intent: Intent, session?: StudioRouteSession) {
    this.assertCurrent(intent)
    const item = this.selected
    const prior = item?.asset
    if (
      !item ||
      !prior ||
      this.preview ||
      prior.format !== 'studio' ||
      asset.format !== 'studio' ||
      prior.version !== asset.version ||
      prior.source.token !== asset.source.token ||
      prior.source.version === asset.source.version ||
      prior.fields.length !== asset.fields.length ||
      prior.fields.some(
        (field, i) =>
          field.id !== asset.fields[i]!.id || !Object.is(field.value, asset.fields[i]!.value),
      )
    )
      throw new Error('Invalid Studio route revision')
    this.update({
      ...item,
      asset,
      routeBase: item.routeBase ?? prior.source,
      ...(session && { routeSession: session }),
    })
  }

  /** Apply one ordered command. Validate the entire batch before publishing
   * anything, including changes to the last-writer order of shared channels. */
  commitFields(edits: readonly Edit[], intent = this.capture()) {
    this.assertCurrent(intent)
    const item = this.selected
    if (!item || this.preview) throw new Error('No idle selection')
    const resolve = commandFields(item.asset)
    const next = new Map<string, Value>()
    for (const { field: id, value } of edits) {
      const field = resolve(id)
      const stored = Object.is(field.value, value)
        ? field.value
        : checkedValue(item.asset.format, value, field)
      if (!Object.is(currentValue(item, field), stored)) next.set(id, stored)
    }
    if (!next.size) return
    this.update({
      ...item,
      writes: [
        ...item.writes.filter((write) => !next.has(write.field)),
        ...Array.from(next, ([field, value]) => ({ field, value })),
      ],
    })
  }

  begin(id: string) {
    const item = this.selected
    const field = item && fieldIndex(item.asset).get(id)
    if (!item || !field) throw new Error('Select a field to edit.')
    this.#sequence++
    this.#gesture = { intent: this.capture(), field, value: currentValue(item, field) }
    this.publish()
  }
  move(value: Value) {
    const gesture = this.#gesture
    if (!gesture) throw new Error('No active edit')
    this.assertCurrent(gesture.intent)
    this.#gesture = {
      ...gesture,
      value: Object.is(value, gesture.field.value)
        ? gesture.field.value
        : checkedValue(this.selected!.asset.format, value, gesture.field),
    }
    this.publish()
  }
  finish() {
    const gesture = this.#gesture
    if (!gesture) return
    this.assertCurrent(gesture.intent)
    const item = this.selected!
    const { field, value } = gesture
    if (Object.is(currentValue(item, field), value)) return this.cancel()
    this.update({
      ...item,
      writes: [
        ...item.writes.filter((write) => write.field !== field.id),
        { field: field.id, value },
      ],
    })
  }
  cancel() {
    if (!this.#gesture) return
    this.#gesture = undefined
    this.publish()
  }

  undo() {
    if (!this.canUndo) return this.cancel()
    this.#gesture = undefined
    this.#history.undo()
    this.#selection = this.#history.current.focus
    this.publish()
  }
  redo() {
    if (!this.canRedo) return this.cancel()
    this.#gesture = undefined
    this.#history.redo()
    this.#selection = this.#history.current.focus
    this.publish()
  }
  clear() {
    this.#gesture = undefined
    this.#scene++
    this.#selection = null
    this.#history = new History<State>({ items: [], focus: null })
    this.publish()
  }
}
