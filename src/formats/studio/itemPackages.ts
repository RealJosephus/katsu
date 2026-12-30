import { readManifest } from '../../assets/manifest'
import { readZipDirectory } from '../../assets/zip'
import { readZipEntry } from '../../assets/zipContent'
import type { ByteSource, Span } from '../../io/source'
import type { StudioItem } from './index'
import { studioItemRow, type StudioItemEntry, type studioItemCatalog } from './items'
import type { StudioReference } from './resolver'
import { itemBoneRow, type StudioItemBones } from './itemBones'
import { tableInteger } from './table'

export interface StudioPackageItem extends StudioItemEntry {
  readonly guid: string
  readonly manifestVersion: string
  readonly table: string
  /** Central directory record of the CSV, independent of bundle compression. */
  readonly record: Span
  readonly member?: { readonly ordinal: number; readonly offset: number; readonly record: Span }
  readonly issue?: string
}

const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const sheet = /^abdata\/studio\/info\/(?:[^/]+\/)*itemlist_[^/]+\.csv$/i
const boneSheet = /^abdata\/studio\/info\/(?:[^/]+\/)*itembonelist_\d+_\d+(?:_generated)?\.csv$/i

/** Sideloader trims and splits physical lines on commas. The second line may be another header. */
function* rows(bytes: Uint8Array, name: string) {
  let start = 0
  for (let row = 0; start < bytes.length; row++) {
    let end = start
    while (end < bytes.length && bytes[end] !== 10 && bytes[end] !== 13) end++
    if (row > 65536 || end - start > 65536) throw new Error('Oversized Studio item CSV ' + name)
    const raw = bytes.subarray(start, end)
    start = end + (bytes[end] === 13 && bytes[end + 1] === 10 ? 2 : 1)
    if (!row) continue
    const line = text.decode(raw).trim()
    if (row > 1 && !line.includes(',')) break
    const values = line.split(',')
    if (row === 1 && tableInteger(values[0]) === undefined) continue
    yield { row, values }
  }
}

/** Read one selected ZIPMOD's manifest and item sheets, leaving the Unity bundles unopened. */
export async function readStudioItemPackage(
  source: ByteSource,
  signal?: AbortSignal,
  includeBones = false,
) {
  const directory = await readZipDirectory(source, signal)
  const manifest = await readManifest(source, directory, signal)
  if (!manifest?.guid) throw new Error('Missing Studio item package GUID')
  const byPath = new Map<string, number[]>()
  const sheets = []
  let total = 0
  for (const [ordinal, entry] of directory.entries.entries()) {
    if (entry.directory) continue
    const path = entry.name.replaceAll('\\', '/')
    const isBones = includeBones && boneSheet.test(path)
    if (sheet.test(path) || isBones) {
      total += entry.size
      if (entry.size > 8 * 1024 * 1024 || total > 32 * 1024 * 1024 || sheets.length >= 4096)
        throw new Error('Oversized Studio item package lists')
      sheets.push({ sheet: entry, isBones })
    }
    const group = byPath.get(path) ?? []
    group.push(ordinal)
    byPath.set(path, group)
  }
  const entries: StudioPackageItem[] = []
  const bones: StudioItemBones[] = []
  const { guid, version: manifestVersion } = manifest
  for (const { sheet, isBones } of sheets) {
    const bytes = await readZipEntry(source, sheet, signal)
    signal?.throwIfAborted()
    for (const { row, values } of rows(bytes, sheet.name)) {
      if (entries.length + bones.length >= 100000) throw new Error('Too many Studio package items')
      if (isBones) {
        const registration = itemBoneRow(sheet.name, sheet.record, row, values)
        if (registration) bones.push(registration)
        continue
      }
      const entry = studioItemRow(sheet.name, row, values)
      if (!entry) throw new Error('Invalid Studio item CSV ' + sheet.name + ' row ' + row)
      const path = 'abdata/' + entry.bundle.replaceAll('\\', '/')
      const hits = byPath.get(path) ?? []
      const ordinal = hits[0]
      const member = ordinal === undefined ? undefined : directory.entries[ordinal]
      const issue =
        hits.length > 1
          ? 'Ambiguous Studio item bundle'
          : !member
            ? 'Missing Studio item bundle'
            : member.issue
      entries.push({
        ...entry,
        guid,
        manifestVersion,
        table: sheet.name,
        record: sheet.record,
        ...(issue
          ? { issue }
          : { member: { ordinal: ordinal!, offset: member!.localOffset, record: member!.record } }),
      })
    }
  }
  return { guid, manifestVersion, entries, bones }
}

/** An explicit UAR identity takes precedence over all base rows and transient local slots. */
export function studioItemResolver(
  base: ReturnType<typeof studioItemCatalog>,
  packages: readonly Awaited<ReturnType<typeof readStudioItemPackage>>[],
) {
  const byGuid = new Map<string, Map<number, StudioPackageItem[]> | null>()
  for (const { guid, entries } of packages) {
    if (byGuid.has(guid)) {
      byGuid.set(guid, null)
      continue
    }
    const slots = new Map<number, StudioPackageItem[]>()
    for (const entry of entries) {
      if (entry.guid !== guid) throw new Error('Mismatched Studio item package')
      const group = slots.get(entry.number) ?? []
      group.push(entry)
      slots.set(entry.number, group)
    }
    byGuid.set(guid, slots)
  }
  function unbound(reason: string) {
    return { status: 'unbound' as const, reason }
  }
  return function resolve(
    key: number,
    item: StudioItem,
    references: ReadonlyMap<number, StudioReference> | null,
  ) {
    if (!references) return unbound('Unreadable Studio references')
    const ref = references.get(key)
    if (!ref) {
      const definition = base.resolve(item)
      return definition
        ? { status: 'base' as const, definition }
        : unbound('Missing base Studio item')
    }
    if (ref.key !== key || ref.slot !== item.number) return unbound('Mismatched Studio reference')
    const slots = byGuid.get(ref.guid)
    if (!slots)
      return unbound(
        slots === null ? 'Ambiguous Studio item package' : 'Missing Studio item package',
      )
    const candidates = slots
      .get(ref.slot)
      ?.filter((row) => row.group === item.group && row.category === item.category)
    if (!candidates?.length) return unbound('Missing Studio package item')
    if (candidates.length !== 1) return unbound('Ambiguous Studio package item')
    const definition = candidates[0]!
    if (!definition.member) return unbound(definition.issue ?? 'Missing Studio item bundle')
    return { status: 'package' as const, definition, member: definition.member }
  }
}
