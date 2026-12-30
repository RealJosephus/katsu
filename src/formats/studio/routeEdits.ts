import { assertOrigin, type ByteSource } from '../../io/source'
import type { RouteKeys } from './routeKeys'
import {
  encodePoints,
  planPoints,
  routeFlag,
  routeMode,
  routeScalar,
  samePoints,
  type StudioRoutePointEdit,
  type StudioRouteAction,
} from './routePoints'
import { studioString } from './folder'
import type { StudioScene } from './index'
import { SceneReader } from './reader'
import { editRouteColor } from './routeColor'
import { readRouteControls, type StudioRouteIndex } from './routes'

export type { StudioRoutePointEdit } from './routePoints'

export interface StudioRouteEdit {
  readonly route: Pick<StudioRouteIndex, 'key' | 'pointData'>
  readonly name?: string
  readonly points?: readonly StudioRoutePointEdit[]
  /** Evaluated after edits to existing fields, using the original point references. */
  readonly actions?: readonly StudioRouteAction[]
  /** Native default allows a start and ten additional points. */
  readonly limitPoints?: boolean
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

type PointTables = Map<number, ReturnType<typeof planPoints>>

export async function routeChanges(
  source: ByteSource,
  scene: StudioScene,
  edits: readonly StudioRouteEdit[],
  request:
    { phase: 'original'; keys: RouteKeys | undefined } | { phase: 'saved'; tables: PointTables },
  signal?: AbortSignal,
) {
  const changes: Change[] = []
  const tables: PointTables = new Map()
  if (!edits.length) return { changes, tables }
  const routes = new Map(scene.objects.filter((o) => o.kind === 4).map((o) => [o.key, o]))
  function flag(offset: number, previous: boolean, value: boolean | undefined) {
    const next = routeFlag(previous, value)
    if (previous !== next) changes.push({ offset, length: 1, data: Uint8Array.of(Number(next)) })
  }
  for (const edit of edits) {
    signal?.throwIfAborted()
    const { key, pointData } = edit.route
    const index = scene.routeIndex.get(key)
    const object = routes.get(key)
    if (!index || !object) throw new Error('Missing or duplicate Studio route ' + key)
    routes.delete(key)
    if (request.phase === 'original') {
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
    const actions = edit.actions === undefined ? [] : edit.actions
    const points = edit.points === undefined ? [] : edit.points
    if (!Array.isArray(actions) || !Array.isArray(points))
      throw new TypeError('Invalid Studio route point list')
    const limit = routeFlag(true, edit.limitPoints)
    if (points.length || actions.length) {
      const controls = await readRouteControls(source, index, signal)
      if (request.phase === 'original') {
        const planned = planPoints(controls, points, actions, limit, request.keys)
        tables.set(key, planned)
        if (!samePoints(planned, controls.points)) {
          const { offset, length } = index.pointData
          changes.push({ offset, length, data: encodePoints(index.version, planned) })
        }
      } else {
        const planned = request.tables.get(key)
        if (!planned || !samePoints(planned, controls.points))
          throw new Error('Saved Studio point table does not match route ' + key)
      }
    }
    const settings = index.pointData.offset + index.pointData.length
    if (
      index.version === '1.0.0' &&
      (edit.active !== undefined || edit.loop !== undefined || edit.visibleLine !== undefined)
    )
      throw new Error('This Studio version has no route flags')
    // DeletePoint calls Stop(true). An explicit active flag can request a restart.
    const stop = actions.some((action) => action.kind === 'remove')
    flag(settings, index.active, edit.active === undefined && stop ? false : edit.active)
    flag(settings + 1, index.loop, edit.loop)
    flag(settings + 2, index.visibleLine, edit.visibleLine)
    if (!extended && (edit.orient !== undefined || edit.color !== undefined))
      throw new Error('This Studio version has no route orientation or color')
    const orient = routeMode(index.orient, edit.orient, 2)
    if (orient !== index.orient) {
      const data = new Uint8Array(4)
      new DataView(data.buffer).setInt32(0, orient, true)
      changes.push({ offset: settings + 3, length: 4, data })
    }
    if (edit.color !== undefined) {
      if (!Array.isArray(edit.color) || edit.color.length !== 4)
        throw new TypeError('Invalid Studio route color')
      const [r, g, b, a] = edit.color
      const color = [routeScalar(r), routeScalar(g), routeScalar(b), routeScalar(a)] as const
      if (color.some((value, i) => !Object.is(value, index.color[i]))) {
        const offset = settings + 7
        const reader = new SceneReader(source, offset, signal)
        const json = await reader.string(4096)
        const value = editRouteColor(json, index.color, color)
        changes.push({ offset, length: reader.offset - offset, data: studioString(value) })
      }
    }
  }
  return { changes: changes.sort((a, b) => a.offset - b.offset), tables }
}
