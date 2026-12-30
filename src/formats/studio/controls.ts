import { assertOrigin, byteSource, subspan, type ByteSource, type Span } from '../../io/source'
import { SceneReader } from './reader'
import { PackedReader } from '../kk/pack'
import type { StudioVector } from './index'

export interface ControlIndex {
  readonly key: number
  readonly savedSex: number
  readonly parameter: Span & { readonly formatVersion: string }
  readonly controls: Span
  readonly settings: Span
}

export interface SavedTarget {
  /** The hidden dictionary key is independent of the slot or bone number. */
  readonly key: number
  readonly position: StudioVector
  readonly rotation: StudioVector
  readonly scale: StudioVector
}

export interface ItemControlIndex {
  readonly key: number
  readonly enabled: boolean
  readonly count: number
  readonly bones: Span
  readonly dynamic: boolean | null
  readonly normalizedTime: number
}

/** Reopen only this item's named controls. A target key is not a bone identifier. */
export async function readItemControls(
  source: ByteSource,
  index: ItemControlIndex,
  signal?: AbortSignal,
) {
  const { bones } = index
  assertOrigin(source, bones)
  const window = byteSource({ ...bones, size: bones.length }, async (range, signal) => {
    const at = subspan(bones, range.offset, range.length)
    return { origin: range, bytes: await source.read(at.offset, at.length, signal) }
  })
  const r = new SceneReader(window, 0, signal)
  const count = await r.count(41)
  if (count !== index.count || count > 65536) r.fail('Invalid Studio item bone count')
  const targets = new Map<string, SavedTarget>()
  async function vector(): Promise<StudioVector> {
    return [await r.float(), await r.float(), await r.float()]
  }
  for (let i = 0; i < count; i++) {
    const name = await r.string()
    if (!name || targets.has(name)) r.fail('Invalid or duplicate Studio item bone')
    targets.set(name, {
      key: await r.key(),
      position: await vector(),
      rotation: await vector(),
      scale: await vector(),
    })
  }
  if (r.remaining) r.fail('Unexpected Studio item control data')
  return { ...index, targets }
}

export type ItemControls = Awaited<ReturnType<typeof readItemControls>>

function reader(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let cursor = 0
  function int() {
    const value = view.getInt32(cursor, true)
    cursor += 4
    return value
  }
  function scalar() {
    const value = view.getFloat32(cursor, true)
    if (!Number.isFinite(value)) throw new Error('Invalid Studio control value')
    cursor += 4
    return value
  }
  function flag() {
    const value = view.getUint8(cursor++)
    if (value > 1) throw new Error('Invalid Studio control switch')
    return value === 1
  }
  function vector(): StudioVector {
    return [scalar(), scalar(), scalar()]
  }
  function target(): SavedTarget {
    return { key: int(), position: vector(), rotation: vector(), scale: vector() }
  }
  function table() {
    const count = int()
    if (count < 0 || count * 44 > bytes.length - cursor)
      throw new Error('Invalid Studio control count')
    const records = new Map<number, SavedTarget>()
    for (let i = 0; i < count; i++) {
      const id = int()
      if (records.has(id)) throw new Error('Duplicate Studio control ' + id)
      records.set(id, target())
    }
    return records
  }
  function group(size: number) {
    return { enabled: flag(), active: Array.from({ length: size }, flag) }
  }
  function finish() {
    if (cursor !== bytes.length) throw new Error('Unexpected Studio control data')
  }
  function settings() {
    const mode = int()
    const animation = { group: int(), category: int(), id: int() }
    const hands = [int(), int()] as const
    cursor += 9 // Appearance fields
    const mouth = scalar()
    const lipSync = flag()
    const gaze = target()
    const ik = group(5),
      fk = group(7)
    const expression = Array.from({ length: 8 }, flag)
    const speed = scalar(),
      pattern = scalar()
    finish()
    return { mode, animation, hands, mouth, lipSync, gaze, ik, fk, expression, speed, pattern }
  }
  return { settings, table, finish }
}

/** Read the two bounded actor ranges, skipping its card, child objects and plugin payloads. */
export async function readActorControls(
  source: ByteSource,
  index: ControlIndex,
  signal?: AbortSignal,
) {
  const { key, controls, settings } = index
  assertOrigin(source, controls)
  assertOrigin(source, settings)
  if (
    settings.length !== 108 ||
    controls.offset + controls.length > settings.offset ||
    controls.length < 8 ||
    (controls.length - 8) % 44 !== 0
  )
    throw new RangeError('Invalid Studio control ranges')
  const tables = reader(await source.read(controls.offset, controls.length, signal))
  const bones = tables.table()
  const targets = tables.table()
  tables.finish()
  const state = reader(await source.read(settings.offset, settings.length, signal)).settings()
  return { key, bones, targets, ...state }
}

export type ActorControls = Awaited<ReturnType<typeof readActorControls>>

/** Studio filters FK levels using the loaded card, even if the scene header differs. */
export async function readActorRigControls(
  source: ByteSource,
  index: ControlIndex,
  signal?: AbortSignal,
) {
  const { parameter, savedSex } = index
  assertOrigin(source, parameter)
  if (
    parameter.formatVersion !== '0.0.5' ||
    parameter.length > 4 * 1024 * 1024 ||
    parameter.offset + parameter.length > index.controls.offset
  )
    throw new Error('Unsupported Studio actor parameter block')
  const reader = new PackedReader(
    await source.read(parameter.offset, parameter.length, signal),
    parameter.offset,
  )
  let version: string | undefined
  let sex: number | undefined
  reader.map((key) => {
    if (key === 'version') version = reader.string()
    else if (key === 'sex') sex = reader.natural()
    else reader.skip()
  })
  reader.finish()
  if (version !== parameter.formatVersion || (sex !== 0 && sex !== 1))
    throw new Error('Invalid Studio actor parameters')
  const controls = await readActorControls(source, index, signal)
  return { ...controls, sex, savedSex }
}

export type ActorRigControls = Awaited<ReturnType<typeof readActorRigControls>>
