import { encode } from '@msgpack/msgpack'
import type { Snapshot } from '../../io/patch'
import { blobSource } from '../../io/source'
import { rootFolder, type StudioFolder } from './folder'
import { readStudio, type StudioScene } from './index'
import { checkedPlugin, pluginIndex, pluginValue, type PluginIndex } from './plugins'
import { routeChanges, type StudioRouteEdit } from './routeEdits'
import { RouteKeys, type StudioRouteSession } from './routeKeys'

export {
  routePointRef,
  type StudioRoutePointRef,
  type NewStudioRoutePoint,
  type StudioRouteAction,
} from './routePoints'
export type { StudioRouteSession } from './routeKeys'
export { locatePlugin, readPlugin } from './plugins'
export type { StudioFolder } from './folder'
export type { StudioRouteEdit, StudioRoutePointEdit } from './routeEdits'

export interface StudioEdit {
  readonly folders?: readonly StudioFolder[]
  readonly routes?: readonly StudioRouteEdit[]
  /** Omit on cold open. Retain the returned session across live route commands. */
  readonly routeSession?: StudioRouteSession
  readonly plugin?: {
    readonly name: string
    /** Exact MessagePack [version, data]. Null deletes an existing entry. */
    readonly value: Uint8Array | null
    /** Required on replacement and removal. Omission means create only. */
    readonly previous?: Uint8Array
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function countBytes(count: number) {
  const data = new Uint8Array(4)
  new DataView(data.buffer).setInt32(0, count, true)
  return data
}

function mapHeader(count: number, width: number) {
  if (width <= 1 && count < 16) return Uint8Array.of(0x80 | count)
  if (width <= 3 && count <= 65535) return Uint8Array.of(0xde, count >>> 8, count)
  return Uint8Array.of(0xdf, count >>> 24, count >>> 16, count >>> 8, count)
}

function frameStart(scene: StudioScene) {
  return scene.extension ? scene.extension.offset - 13 : scene.roots.size
}

function pluginParts(
  blob: Blob,
  index: PluginIndex,
  name: string,
  value: Uint8Array<ArrayBuffer> | null,
) {
  const { count, match, body } = index
  const size = count + (match ? 0 : 1) - (value === null ? 1 : 0)
  if (!size) return []
  const header = mapHeader(size, index.width)
  // Reuse every untouched key/value byte, including non-canonical key encodings.
  const before = blob.slice(body, match ? (value ? match.value : match.start) : blob.size)
  const key = match ? new Uint8Array() : Uint8Array.from(encode(name))
  const after = blob.slice(match?.end ?? blob.size)
  const length = header.length + before.size + key.length + (value?.length ?? 0) + after.size
  if (length > 0x7fffffff) throw new RangeError('KKEx payload exceeds the signed length limit')
  return [
    Uint8Array.of(4, 75, 75, 69, 120),
    countBytes(3),
    countBytes(length),
    header,
    before,
    key,
    value ?? new Uint8Array(),
    after,
  ]
}

async function plan(source: Snapshot, edit: StudioEdit, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (source.size !== source.blob.size) throw new Error('Invalid snapshot length')
  if (edit.plugin?.previous !== undefined) checkedPlugin(edit.plugin.previous)
  if (edit.plugin?.value != null) checkedPlugin(edit.plugin.value)
  const plugin = edit.plugin && {
    name: edit.plugin.name,
    value: edit.plugin.value === null ? null : new Uint8Array(edit.plugin.value),
    previous: edit.plugin.previous && new Uint8Array(edit.plugin.previous),
  }
  const folders = structuredClone(edit.folders ?? [])
  const routes = structuredClone(edit.routes ?? [])
  const session = edit.routeSession && structuredClone(edit.routeSession)
  const original = blobSource(source.blob, source.token, source.version)
  // A retired auxiliary key may now exceed every key still in the file.
  // Live folder additions and plugin changes share the route session.
  const structural = routes.some((route) => route.actions?.length)
  const controls =
    structural || (session && (folders.length || plugin)) ? new RouteKeys() : undefined
  const scene = await readStudio(original, signal, controls && ((key) => controls.claim(key)))
  controls?.load(scene, session)
  for (const folder of folders) controls?.claim(folder.key)
  const { changes, tables } = await routeChanges(
    original,
    scene,
    routes,
    { phase: 'original', keys: controls },
    signal,
  )
  let end = scene.roots.offset
  for (const change of changes) {
    if (
      change.offset < end ||
      change.offset + change.length > scene.roots.offset + scene.roots.length
    )
      throw new Error('Invalid Studio route edit range')
    end = change.offset + change.length
  }
  if (scene.objectCount + folders.length > 100000) throw new Error('Too many Studio objects')
  const keys = new Set<number>()
  const rows = folders.map((folder) => {
    if (folder.key < scene.nextKey || keys.has(folder.key))
      throw new Error('Studio folder key is reserved or duplicated')
    keys.add(folder.key)
    return rootFolder(folder)
  })
  const unverifiedPlugins: string[] = []
  const index = await pluginIndex(
    original,
    scene,
    plugin?.name ?? null,
    signal,
    controls &&
      ((id) => {
        if (id !== plugin?.name || plugin.value !== null) unverifiedPlugins.push(id)
      }),
  )
  if (controls && plugin?.value && !index.match) unverifiedPlugins.push(plugin.name)
  if (plugin) {
    if (!index.match) {
      if (plugin.previous || !plugin.value) throw new Error('Missing KKEx plugin ' + plugin.name)
    } else {
      const current = await pluginValue(original, index, signal)
      if (!current || !plugin.previous || !sameBytes(current, plugin.previous))
        throw new Error('KKEx plugin already exists or has changed')
    }
  }
  return {
    original,
    scene,
    folders,
    rows,
    plugin,
    index,
    routes,
    changes,
    tables,
    session: controls?.session(unverifiedPlugins) ?? session,
  }
}

type Plan = Awaited<ReturnType<typeof plan>>

async function verify(plan: Plan, copy: Blob, signal?: AbortSignal) {
  const { scene, original, folders, plugin, index } = plan
  const staged = blobSource(copy)
  const after = await readStudio(staged, signal)
  if (
    scene.version !== after.version ||
    scene.rootCount + folders.length !== after.rootCount ||
    scene.objectCount + folders.length !== after.objectCount
  )
    throw new Error('Saved Studio hierarchy does not match the requested edit')

  // Compare untouched source ranges at their independently recovered output offsets.
  async function retained(before: number, result: number, length: number) {
    for (let offset = 0; offset < length; offset += 1024 * 1024) {
      const size = Math.min(1024 * 1024, length - offset)
      const [a, b] = await Promise.all([
        original.read(before + offset, size, signal),
        staged.read(result + offset, size, signal),
      ])
      if (!sameBytes(a, b))
        throw new Error('Unexpected Studio change near byte ' + (result + offset))
    }
  }
  const end = scene.roots.offset + scene.roots.length
  const newEnd = after.roots.offset + after.roots.length
  if (
    scene.roots.offset !== after.roots.offset ||
    frameStart(scene) - end !== frameStart(after) - newEnd
  )
    throw new Error('Saved Studio section length changed')
  await retained(0, 0, scene.roots.offset - 4)
  let before = scene.roots.offset
  let result = after.roots.offset
  for (const { offset, length, data } of plan.changes) {
    const gap = offset - before
    await retained(before, result, gap)
    result += gap
    if (!sameBytes(await staged.read(result, data.length, signal), data))
      throw new Error('Unexpected Studio route data at byte ' + result)
    result += data.length
    before = offset + length
  }
  if (result + end - before + plan.rows.reduce((total, row) => total + row.length, 0) !== newEnd)
    throw new Error('Saved Studio root length mismatch')
  await retained(before, result, end - before)
  if (
    (
      await routeChanges(
        staged,
        after,
        plan.routes,
        { phase: 'saved', tables: plan.tables },
        signal,
      )
    ).changes.length
  )
    throw new Error('Saved Studio route does not match the requested edit')
  await retained(end, newEnd, frameStart(scene) - end)

  for (const [i, folder] of folders.entries()) {
    const row = after.objects[scene.objectCount + i]!
    const vector = (stored: readonly number[], requested: readonly number[]) =>
      stored.every((value, j) => Object.is(value, Math.fround(requested[j]!)))
    if (
      row.key !== folder.key ||
      row.kind !== 3 ||
      row.parent !== null ||
      row.name !== folder.name ||
      row.treeState !== 0 ||
      row.visible !== (folder.visible ?? true) ||
      !vector(row.position, folder.position ?? [0, 0, 0]) ||
      !vector(row.rotation, folder.rotation ?? [0, 0, 0]) ||
      !vector(row.scale, folder.scale ?? [1, 1, 1])
    )
      throw new Error('Saved Studio folder mismatch at key ' + folder.key)
  }
  if (!plugin) {
    if (original.size - frameStart(scene) !== staged.size - frameStart(after))
      throw new Error('Unexpected Studio extension size')
    return retained(frameStart(scene), frameStart(after), original.size - frameStart(scene))
  }
  const next = await pluginIndex(staged, after, plugin.name, signal)
  const saved = await pluginValue(staged, next, signal)
  if (plugin.value === null ? saved !== undefined : !saved || !sameBytes(saved, plugin.value))
    throw new Error('Saved KKEx plugin mismatch')
  const count = index.count + (index.match ? 0 : 1) - (plugin.value === null ? 1 : 0)
  const width = count ? mapHeader(count, index.width).length : 0
  if (count !== next.count || next.width !== width)
    throw new Error('Saved KKEx plugin count mismatch')
  const old = index.match
  const prefix = (old ? (saved ? old.value : old.start) : original.size) - index.body
  const suffix = old ? original.size - old.end : 0
  if (next.match && (old ? next.match.value : next.match.start) !== next.body + prefix)
    throw new Error('Saved KKEx plugin order changed')
  if ((next.match?.end ?? next.body + prefix) + suffix !== staged.size)
    throw new Error('Saved KKEx plugin boundaries changed')
  await retained(index.body, next.body, prefix)
  await retained(original.size - suffix, staged.size - suffix, suffix)
  signal?.throwIfAborted()
}

/** Recheck a delivered file against the original snapshot and the intended change. */
export async function verifyStudio(
  source: Snapshot,
  copy: Blob,
  edit: StudioEdit,
  signal?: AbortSignal,
) {
  return verify(await plan(source, edit, signal), copy, signal)
}

/** Edit routes, append root folders and change at most one named plugin in a single copy. */
export async function writeStudio(source: Snapshot, edit: StudioEdit, signal?: AbortSignal) {
  return (await stageStudio(source, edit, signal)).copy
}

/** Unlike a new file load, editing in place retains non-serialized guide reservations. */
export async function stageStudio(source: Snapshot, edit: StudioEdit, signal?: AbortSignal) {
  const request = await plan(source, edit, signal)
  const { scene, rows, index, plugin } = request
  const { blob } = source
  // An unchanged route batch keeps the original immutable snapshot and
  // must not invalidate control handles or consume an undo step.
  if (!request.changes.length && !rows.length && !plugin) {
    signal?.throwIfAborted()
    return { copy: blob, session: request.session }
  }
  const { offset, length } = scene.roots
  const frame = frameStart(scene)
  const roots: BlobPart[] = []
  let cursor = offset
  for (const change of request.changes) {
    if (change.offset > cursor) roots.push(blob.slice(cursor, change.offset))
    roots.push(change.data)
    cursor = change.offset + change.length
  }
  roots.push(blob.slice(cursor, offset + length))
  const copy = new Blob(
    [
      blob.slice(0, offset - 4),
      countBytes(scene.rootCount + rows.length),
      ...roots,
      ...rows,
      blob.slice(offset + length, frame),
      ...(plugin ? pluginParts(blob, index, plugin.name, plugin.value) : [blob.slice(frame)]),
    ],
    { type: blob.type },
  )
  await verify(request, copy, signal)
  return { copy, session: request.session }
}
