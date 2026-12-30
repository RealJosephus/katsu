import type { SavedTarget } from './controls'
import type { StudioVector } from './index'
import type { RouteKeys } from './routeKeys'
import { pointBytes, type StudioRouteControls, type StudioRoutePoint } from './routes'

type Values = Omit<StudioRoutePoint, 'range'>
type TransformEdit = Partial<Omit<SavedTarget, 'key'>>

export interface NewStudioRoutePoint extends TransformEdit {
  readonly speed?: number
  readonly easeType?: number
  readonly connection?: number
  readonly link?: boolean
  readonly aid?: TransformEdit & { readonly initialized?: boolean }
}

export interface StudioRoutePointEdit extends NewStudioRoutePoint {
  readonly index: number
  readonly key: number
  readonly aid?: NewStudioRoutePoint['aid'] & { readonly key: number }
}

/** Every reference names a row in the original snapshot, even after a move. */
export interface StudioRoutePointRef {
  readonly index: number
  readonly key: number
  readonly aidKey: number | null
}

export type StudioRouteAction =
  | { readonly kind: 'append'; readonly value?: NewStudioRoutePoint }
  | {
      readonly kind: 'insert'
      readonly before: StudioRoutePointRef
      readonly value?: NewStudioRoutePoint
    }
  | { readonly kind: 'remove'; readonly point: StudioRoutePointRef }
  | {
      readonly kind: 'move'
      readonly point: StudioRoutePointRef
      readonly before: StudioRoutePointRef | null
    }

export function routePointRef(point: StudioRoutePoint, index: number): StudioRoutePointRef {
  return { index, key: point.key, aidKey: point.aid?.key ?? null }
}

const zero: StudioVector = [0, 0, 0]
const one: StudioVector = [1, 1, 1]

export function routeScalar(value: number) {
  const stored = Math.fround(value)
  if (!Number.isFinite(value) || !Number.isFinite(stored) || (value !== 0 && stored === 0))
    throw new RangeError('Invalid Studio route component')
  return stored
}

export function routeFlag(previous: boolean, value: boolean | undefined) {
  if (value === undefined) return previous
  if (typeof value !== 'boolean') throw new TypeError('Invalid Studio route flag')
  return value
}

export function routeMode(previous: number, value: number | undefined, max: number) {
  if (value === undefined) return previous
  if (!Number.isInteger(value) || value < 0 || value > max)
    throw new RangeError('Invalid Studio route mode')
  return value
}

function vector(previous: StudioVector, value: StudioVector | undefined): StudioVector {
  if (value === undefined) return previous
  if (!Array.isArray(value) || value.length !== 3)
    throw new TypeError('Invalid Studio route vector')
  return [routeScalar(value[0]), routeScalar(value[1]), routeScalar(value[2])]
}

function transform(t: SavedTarget, edit: TransformEdit): SavedTarget {
  return {
    key: t.key,
    position: vector(t.position, edit.position),
    rotation: vector(t.rotation, edit.rotation),
    scale: vector(t.scale, edit.scale),
  }
}

function update(p: Values, edit: NewStudioRoutePoint): Values {
  if (
    !p.aid &&
    (edit.connection !== undefined || edit.link !== undefined || edit.aid !== undefined)
  )
    throw new Error('This Studio version has no route connection or auxiliary point')
  const speed = edit.speed === undefined ? p.speed : routeScalar(edit.speed)
  if (edit.speed !== undefined && speed <= 0) throw new RangeError('Invalid Studio route speed')
  return {
    ...transform(p, edit),
    speed,
    easeType: routeMode(p.easeType, edit.easeType, 31),
    legacyByte: p.legacyByte,
    connection: routeMode(p.connection, edit.connection, 1),
    link: routeFlag(p.link, edit.link),
    aid:
      p.aid && edit.aid !== undefined
        ? {
            ...transform(p.aid, edit.aid),
            initialized: routeFlag(p.aid.initialized, edit.aid.initialized),
          }
        : p.aid,
  }
}

function initial(
  version: string,
  { key, aidKey }: { key: number; aidKey: number },
  position: StudioVector,
): Values {
  return {
    key,
    position,
    rotation: zero,
    scale: one,
    speed: 2,
    easeType: 21,
    legacyByte: version === '1.0.3' ? 0 : null,
    connection: 0,
    link: false,
    aid:
      version === '1.0.4.2'
        ? { key: aidKey, position: one, rotation: zero, scale: one, initialized: false }
        : null,
  }
}

interface Row {
  readonly value: Values
  previous: Row | null
  next: Row | null
}

// A newly inserted point has position only. When switching it to a
// curve, Studio initializes the aid halfway to its current successor.
// The last point wraps to the start at the origin, even on an open path.
function addedPoint(base: Values, edit: NewStudioRoutePoint, next: StudioVector): Values {
  if ('key' in edit || (edit.aid && 'key' in edit.aid))
    throw new Error('New Studio route keys are allocated by the scene')
  const point = update(base, edit)
  if (point.connection !== 1 || !point.aid || edit.aid?.initialized !== undefined) return point
  const half = (i: number) => routeScalar((next[i]! - point.position[i]!) / 2)
  const position: StudioVector = edit.aid?.position
    ? point.aid.position
    : [half(0), half(1), half(2)]
  return { ...point, aid: { ...point.aid, position, initialized: true } }
}

/** Apply field changes first, then structural commands in request order.
 * Original ordinals index stable nodes, so a deleted key can be reused without
 * making a stale reference valid again. Moves never copy adjacent records. */
export function planPoints(
  controls: StudioRouteControls,
  edits: readonly StudioRoutePointEdit[],
  actions: readonly StudioRouteAction[],
  limitPoints: boolean,
  keys: RouteKeys | undefined,
) {
  const { version, points } = controls
  const extended = version === '1.0.4.2'
  if (edits.length > points.length || actions.length > 65536)
    throw new RangeError('Invalid Studio route edit count')
  const changes = new Map<number, Values>()
  for (const edit of edits) {
    const point = points[edit.index]
    if (
      !Number.isInteger(edit.index) ||
      !point ||
      point.key !== edit.key ||
      changes.has(edit.index)
    )
      throw new Error('Missing, stale or duplicate Studio route point')
    if (edit.aid !== undefined && (!point.aid || edit.aid.key !== point.aid.key))
      throw new Error('Stale Studio auxiliary point')
    changes.set(edit.index, update(point, edit))
  }
  const values = points.map((p, i) => changes.get(i) ?? p)
  if (!actions.length) return values
  if (!keys) throw new Error('Missing Studio route key table')
  if (!values.length) values.push(initial(version, keys.start(controls.key, extended), zero))
  const start: Row = { value: values[0]!, previous: null, next: null }
  const rows: (Row | undefined)[] = [start]
  let last = start
  let count = values.length
  for (let i = 1; i < count; i++) {
    const row: Row = { value: values[i]!, previous: last, next: null }
    last.next = row
    last = row
    rows.push(row)
  }
  function locate(ref: StudioRoutePointRef) {
    const p = points[ref.index]
    const row = rows[ref.index]
    if (
      !Number.isInteger(ref.index) ||
      !row ||
      !p ||
      p.key !== ref.key ||
      (p.aid?.key ?? null) !== ref.aidKey
    )
      throw new Error('Stale Studio route point reference')
    if (row === start) throw new Error('The Studio route start is fixed')
    return row
  }
  function insert(row: Row, before: Row | null) {
    const previous = before ? before.previous! : last
    row.previous = previous
    row.next = before
    previous.next = row
    if (before) before.previous = row
    else last = row
  }
  for (const action of actions) {
    if (action.kind === 'remove' || action.kind === 'move') {
      const row = locate(action.point)
      const before = action.kind === 'move' && action.before !== null ? locate(action.before) : null
      if (row === before) continue
      const previous = row.previous!
      previous.next = row.next
      if (row.next) row.next.previous = previous
      else last = previous
      if (action.kind === 'move') insert(row, before)
      else {
        if (changes.has(action.point.index))
          throw new Error('Cannot edit and remove the same Studio route point')
        keys.remove(row.value.key, row.value.aid?.key ?? null)
        rows[action.point.index] = undefined
        count--
      }
    } else if (action.kind === 'append' || action.kind === 'insert') {
      if (count >= 65536 || (limitPoints && count > 10))
        throw new RangeError('Studio route point limit reached')
      const before = action.kind === 'insert' ? locate(action.before) : null
      const previous = before ? before.previous! : last
      // The first guide only rotates, regardless of the stored position.
      const base = initial(
        version,
        keys.add(extended),
        previous === start ? zero : previous.value.position,
      )
      const edit = action.value === undefined ? {} : action.value
      const value = addedPoint(base, edit, before?.value.position ?? zero)
      insert({ value, previous: null, next: null }, before)
      count++
    } else throw new Error('Unknown Studio route action')
  }
  const result: Values[] = []
  for (let row: Row | null = start; row; row = row.next) result.push(row.value)
  return result
}

export function encodePoints(version: string, points: readonly Values[]) {
  const stride = pointBytes(version)
  const data = new Uint8Array(4 + points.length * stride)
  const view = new DataView(data.buffer)
  view.setInt32(0, points.length, true)
  function target(offset: number, t: SavedTarget) {
    view.setInt32(offset, t.key, true)
    for (const axis of [t.position, t.rotation, t.scale]) {
      for (const component of axis) {
        offset += 4
        view.setFloat32(offset, component, true)
      }
    }
  }
  for (const [i, p] of points.entries()) {
    const at = 4 + i * stride
    target(at, p)
    view.setFloat32(at + 40, p.speed, true)
    view.setInt32(at + 44, p.easeType, true)
    if (p.legacyByte !== null) data[at + 48] = p.legacyByte
    if (p.aid) {
      view.setInt32(at + 48, p.connection, true)
      target(at + 52, p.aid)
      data[at + 92] = Number(p.aid.initialized)
      data[at + 93] = Number(p.link)
    }
  }
  return data
}

function sameTarget(a: SavedTarget, b: SavedTarget) {
  return (
    a.key === b.key &&
    (['position', 'rotation', 'scale'] as const).every((axis) =>
      a[axis].every((v, i) => Object.is(v, b[axis][i])),
    )
  )
}

/** Compare semantics after an independent parse, including key order,
 * ignored legacy bytes, inactive guide fields and signed zero. */
export function samePoints(a: readonly Values[], b: readonly Values[]) {
  return (
    a.length === b.length &&
    a.every((p, i) => {
      const q = b[i]!
      return (
        sameTarget(p, q) &&
        Object.is(p.speed, q.speed) &&
        p.easeType === q.easeType &&
        p.legacyByte === q.legacyByte &&
        p.connection === q.connection &&
        p.link === q.link &&
        (p.aid === null
          ? q.aid === null
          : q.aid !== null && sameTarget(p.aid, q.aid) && p.aid.initialized === q.aid.initialized)
      )
    })
  )
}
