import type { SerializedFile } from '../../assets/serialized'
import { assertOrigin, type ByteSource, type Span } from '../../io/source'
import type { StudioPackageItem } from './itemPackages'
import { orderedStudioInfo, type StudioItemDefinition } from './items'
import { studioTablesMatching, tableInteger } from './table'

export interface StudioItemBones {
  readonly group: number
  readonly category: number
  readonly number: number
  readonly table: string
  readonly row: number
  readonly names: readonly string[]
  readonly range: Span
}

const sheet = /^ItemBoneList_(\d+)_(\d+)(?:_generated)?$/i

export function itemBoneRow(
  table: string,
  range: Span,
  row: number,
  values: readonly string[],
): StudioItemBones | undefined {
  const number = tableInteger(values[0])
  if (number === undefined) return
  const name = table
    .replaceAll('\\', '/')
    .split('/')
    .at(-1)!
    .replace(/\.csv$/i, '')
  const parts = sheet.exec(name)
  const group = tableInteger(parts?.[1]),
    category = tableInteger(parts?.[2])
  if (group === undefined || category === undefined)
    throw new Error('Invalid Studio item bone table ' + table)
  const names = values.slice(1).filter((name) => name.length > 0)
  if (new Set(names).size !== names.length)
    throw new Error('Duplicate Studio item bone in ' + table + ' row ' + row)
  return { group, category, number, table, range, row, names }
}

export async function readStudioItemBones(
  source: ByteSource,
  file: SerializedFile,
  signal?: AbortSignal,
) {
  const lists: StudioItemBones[] = []
  let bytes = 0
  for await (const table of studioTablesMatching(
    source,
    file,
    (name) => sheet.test(name),
    signal,
  )) {
    bytes += table.range.length
    if (bytes > 32 * 1024 * 1024) throw new Error('Oversized Studio item bone tables')
    for (let i = 1; i < table.rows.length; i++) {
      const row = itemBoneRow(table.name, table.range, i, table.rows[i]!)
      if (row) lists.push(row)
    }
  }
  return lists
}

type Key = Pick<StudioItemBones, 'group' | 'category' | 'number'>
const key = ({ group, category, number }: Key) => group + '/' + category + '/' + number

/** ItemBoneList keys come from the sheet name and the original item number. */
export function studioItemBoneCatalog(
  bundles: readonly { path: string; lists: readonly StudioItemBones[] }[],
  packages: readonly { guid: string; bones: readonly StudioItemBones[] }[] = [],
) {
  const base = new Map<string, StudioItemBones>()
  for (const { lists } of orderedStudioInfo(bundles))
    for (const row of lists) base.set(key(row), row)
  const mods = new Map<string, Map<string, StudioItemBones>>()
  for (const { guid, bones } of packages) {
    if (mods.has(guid)) throw new Error('Ambiguous Studio bone package')
    const registered = new Map<string, StudioItemBones>()
    for (const row of bones) {
      const id = key(row)
      if (registered.has(id)) throw new Error('Ambiguous Studio package bone list ' + id)
      registered.set(id, row)
    }
    mods.set(guid, registered)
  }
  return function resolve(definition: StudioItemDefinition | StudioPackageItem) {
    if (!('guid' in definition)) return base.get(key(definition))
    const row = mods.get(definition.guid)?.get(key(definition))
    if (row) assertOrigin(definition.record, row.range)
    return row
  }
}
