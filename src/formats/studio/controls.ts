import { assertOrigin, type ByteSource, type Span } from '../../io/source'
import type { StudioVector } from './index'

export interface ControlIndex {
  readonly key: number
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
