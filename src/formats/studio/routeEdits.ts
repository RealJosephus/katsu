import { assertOrigin, type ByteSource } from '../../io/source'
import type { SavedTarget } from './controls'
import { studioString } from './folder'
import type { StudioScene } from './index'
import { SceneReader } from './reader'
import { editRouteColor } from './routeColor'
import { readRouteControls, type StudioRouteIndex } from './routes'

type TransformEdit = Partial<Omit<SavedTarget, 'key'>>

export interface StudioRoutePointEdit extends TransformEdit {
  /** Check both the ordinal and the hidden key. Neither can be reassigned. */
  readonly index: number
  readonly key: number
  readonly speed?: number
  readonly easeType?: number
  readonly connection?: number
  readonly link?: boolean
  readonly aid?: TransformEdit & { readonly key: number; readonly initialized?: boolean }
}

export interface StudioRouteEdit {
  readonly route: Pick<StudioRouteIndex, 'key' | 'pointData'>
  readonly name?: string
  readonly points?: readonly StudioRoutePointEdit[]
  readonly active?: boolean
  readonly loop?: boolean
  readonly visibleLine?: boolean
  readonly orient?: number
  readonly color?: StudioRouteIndex['color']
}

interface Change {
  readonly offset: number
  readonly length: number
  readonly data: Uint8Array<ArrayBuffer>
}

function scalar(value: number) {
  const stored = Math.fround(value)
  if (!Number.isFinite(value) || !Number.isFinite(stored) || (value !== 0 && stored === 0))
    throw new RangeError('Invalid Studio route component')
  return stored
}

function fields(changes: Change[], table?: Change) {
  let dirty = false
  function bytes(offset: number, length: number) {
    if (table) {
      if (!dirty) changes.push(table)
      dirty = true
      return new DataView(table.data.buffer, table.data.byteOffset + offset - table.offset, length)
    }
    const data = new Uint8Array(length)
    changes.push({ offset, length, data })
    return new DataView(data.buffer)
  }
  function flag(at: number, previous: boolean, value: boolean | undefined) {
    if (value === undefined || value === previous) return
    if (typeof value !== 'boolean') throw new TypeError('Invalid Studio route flag')
    bytes(at, 1).setUint8(0, Number(value))
  }
  function mode(at: number, previous: number, value: number | undefined, max: number) {
    if (value === undefined) return
    if (!Number.isInteger(value) || value < 0 || value > max)
      throw new RangeError('Invalid Studio route mode')
    if (previous === value) return
    bytes(at, 4).setInt32(0, value, true)
  }
  function numberAt(at: number, previous: number, value: number) {
    const stored = scalar(value)
    if (Object.is(previous, stored)) return
    bytes(at, 4).setFloat32(0, stored, true)
  }
  function target(at: number, previous: SavedTarget, edit: TransformEdit) {
    let offset = at + 4
    for (const axis of ['position', 'rotation', 'scale'] as const) {
      const vector = edit[axis]
      if (vector !== undefined) {
        if (!Array.isArray(vector) || vector.length !== 3)
          throw new TypeError('Invalid Studio route vector')
        for (let i = 0; i < 3; i++) numberAt(offset + i * 4, previous[axis][i]!, vector[i]!)
      }
      offset += 12
    }
  }

  return { flag, mode, numberAt, target }
}

/** Resolve every write against the parser's own offsets. Replanning against
 * a delivered scene must produce no changes, even when strings moved records. */
export async function routeChanges(
  source: ByteSource,
  scene: StudioScene,
  edits: readonly StudioRouteEdit[],
  phase: 'original' | 'saved',
  signal?: AbortSignal,
) {
  const changes: Change[] = []
  if (!edits.length) return changes
  const routes = new Map(scene.objects.filter((o) => o.kind === 4).map((o) => [o.key, o]))
  const { flag, mode } = fields(changes)
  for (const edit of edits) {
    signal?.throwIfAborted()
    const { key, pointData } = edit.route
    const index = scene.routeIndex.get(key)
    const object = routes.get(key)
    if (!index || !object) throw new Error('Missing or duplicate Studio route ' + key)
    routes.delete(key)
    if (phase === 'original') {
      assertOrigin(source, pointData)
      if (
        pointData.offset !== index.pointData.offset ||
        pointData.length !== index.pointData.length
      )
        throw new Error('Mismatched Studio route range')
    }
    const extended = index.version === '1.0.4.2'
    if (edit.name !== undefined && object.name !== edit.name) {
      // Type, key, nine floats, tree state and visibility precede the name.
      const offset = object.range.offset + 49
      const reader = new SceneReader(source, offset, signal)
      await reader.string()
      changes.push({ offset, length: reader.offset - offset, data: studioString(edit.name) })
    }
    const settings = index.pointData.offset + index.pointData.length
    if (
      index.version === '1.0.0' &&
      (edit.active !== undefined || edit.loop !== undefined || edit.visibleLine !== undefined)
    )
      throw new Error('This Studio version has no route flags')
    flag(settings, index.active, edit.active)
    flag(settings + 1, index.loop, edit.loop)
    flag(settings + 2, index.visibleLine, edit.visibleLine)
    if (!extended && (edit.orient !== undefined || edit.color !== undefined))
      throw new Error('This Studio version has no route orientation or color')
    mode(settings + 3, index.orient, edit.orient, 2)
    if (edit.color !== undefined) {
      if (!Array.isArray(edit.color) || edit.color.length !== 4)
        throw new TypeError('Invalid Studio route color')
      const [r, g, b, a] = edit.color
      const color = [scalar(r), scalar(g), scalar(b), scalar(a)] as const
      if (color.some((value, i) => !Object.is(value, index.color[i]))) {
        const offset = settings + 7
        const reader = new SceneReader(source, offset, signal)
        const json = await reader.string(4096)
        const value = editRouteColor(json, index.color, color)
        changes.push({ offset, length: reader.offset - offset, data: studioString(value) })
      }
    }

    if (edit.points === undefined) continue
    if (!Array.isArray(edit.points)) throw new TypeError('Invalid Studio route point list')
    if (!edit.points.length) continue
    const { points } = await readRouteControls(source, index, signal)
    // One bounded copy preserves every untouched point byte, including
    // the legacy flag. Dense edits do not create a Blob part per component.
    const { offset, length } = index.pointData
    const table =
      phase === 'original'
        ? { offset, length, data: await source.read(offset, length, signal) }
        : undefined
    const write = fields(changes, table)
    const seen = new Set<number>()
    for (const change of edit.points) {
      const point = points[change.index]
      if (
        !Number.isInteger(change.index) ||
        !point ||
        point.key !== change.key ||
        seen.has(change.index)
      )
        throw new Error('Missing, stale or duplicate Studio route point')
      seen.add(change.index)
      const at = point.range.offset
      write.target(at, point, change)
      if (change.speed !== undefined) {
        if (!(change.speed > 0)) throw new RangeError('Invalid Studio route speed')
        write.numberAt(at + 40, point.speed, change.speed)
      }
      write.mode(at + 44, point.easeType, change.easeType, 31)
      if (
        !extended &&
        (change.connection !== undefined || change.aid !== undefined || change.link !== undefined)
      )
        throw new Error('This Studio version has no route connection or auxiliary point')
      write.mode(at + 48, point.connection, change.connection, 1)
      if (change.aid !== undefined) {
        if (!point.aid || change.aid.key !== point.aid.key)
          throw new Error('Stale Studio auxiliary point')
        write.target(at + 52, point.aid, change.aid)
        write.flag(at + 92, point.aid.initialized, change.aid.initialized)
      }
      write.flag(at + 93, point.link, change.link)
    }
  }
  return changes.sort((a, b) => a.offset - b.offset)
}
