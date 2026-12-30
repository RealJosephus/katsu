import type { SerializedFile } from '../../assets/serialized'
import type { ByteSource, Span } from '../../io/source'
import type { StudioItem } from './index'
import { studioTablesMatching, tableInteger } from './table'

type ItemKey = Pick<StudioItem, 'group' | 'category' | 'number'>

export interface StudioItemEntry extends ItemKey {
  readonly label: string
  readonly manifest: string
  readonly bundle: string
  readonly asset: string
  readonly childRoot: string
  readonly animated: boolean
  readonly scalable: boolean
  readonly row: number
}

export interface StudioItemList {
  readonly name: string
  readonly pathId: bigint
  readonly range: Span
  readonly entries: readonly StudioItemEntry[]
}

export interface StudioItemDefinition extends StudioItemEntry {
  readonly source: string
  readonly table: string
  readonly pathId: bigint
  readonly range: Span
}

export function studioItemRow(
  name: string,
  row: number,
  values: readonly string[],
): StudioItemEntry | undefined {
  const number = tableInteger(values[0])
  if (number === undefined) return
  const group = tableInteger(values[1])
  const category = tableInteger(values[2])
  const bundle = values[5],
    asset = values[6]
  const invalid = 'Invalid Studio item in ' + name + ' row ' + row
  if (group === undefined || category === undefined || !bundle || !asset || values.length < 16)
    throw new Error(invalid)
  function flag(column: number) {
    const value = values[column]!.trim().toLowerCase()
    if (value !== 'true' && value !== 'false') throw new Error(invalid + ' column ' + column)
    return value === 'true'
  }
  return {
    group,
    category,
    number,
    label: values[3]!,
    manifest: values[4]!,
    bundle,
    asset,
    childRoot: values[7]!,
    animated: flag(8),
    scalable: flag(15),
    row,
  }
}

const itemList = /^ItemList_(\d+)_(\d+)_(\d+)$/i

/** A nonnumeric item number terminates this sheet, even if later rows contain data. */
export async function readStudioItemLists(
  source: ByteSource,
  file: SerializedFile,
  signal?: AbortSignal,
) {
  const lists: StudioItemList[] = []
  let total = 0
  for await (const { name, pathId, range, rows } of studioTablesMatching(
    source,
    file,
    (n) => itemList.test(n),
    signal,
  )) {
    total += range.length
    if (total > 32 * 1024 * 1024) throw new Error('Oversized Studio item lists')
    const entries: StudioItemEntry[] = []
    for (let row = 1; row < rows.length; row++) {
      const values = rows[row]!
      const entry = studioItemRow(name, row, values)
      if (!entry) break
      entries.push(entry)
    }
    lists.push({ name, pathId, range, entries })
  }
  return lists
}

function key({ group, category, number }: ItemKey) {
  return group + '/' + category + '/' + number
}

function order(list: StudioItemList) {
  const parts = itemList.exec(list.name)
  const version = tableInteger(parts?.[1]),
    group = tableInteger(parts?.[2]),
    category = tableInteger(parts?.[3])
  if (version === undefined || group === undefined || category === undefined)
    throw new Error('Invalid Studio item list ' + list.name)
  return { list, group, category, version }
}

export function orderedStudioInfo<T>(bundles: readonly { path: string; lists: readonly T[] }[]) {
  const sources = new Map<string, readonly T[]>()
  for (const { path, lists } of bundles) {
    const source = path.toLowerCase()
    if (!/^studio\/info\/\d+\.unity3d$/.test(source) || sources.has(source))
      throw new Error('Invalid or duplicate Studio info bundle ' + path)
    sources.set(source, lists)
  }
  return [...sources.keys()].sort().map((source) => ({ source, lists: sources.get(source)! }))
}

/** Base Studio info bundles load in path order, then by numeric group, category and version.
 *  Each record uses its own columns for lookup, independently of the sheet name. */
export function studioItemCatalog(
  bundles: readonly { path: string; lists: readonly StudioItemList[] }[],
) {
  const entries = new Map<string, StudioItemDefinition>()
  const replaced: StudioItemDefinition[] = []
  for (const { source, lists } of orderedStudioInfo(bundles)) {
    const ordered = lists
      .map(order)
      .sort((a, b) => a.group - b.group || a.category - b.category || a.version - b.version)
    let previous: string | undefined
    for (const { list, group, category, version } of ordered) {
      const index = key({ group, category, number: version })
      if (previous === index)
        throw new Error('Duplicate Studio item list ' + list.name + ' in ' + source)
      previous = index
      for (const row of list.entries) {
        const id = key(row)
        const old = entries.get(id)
        if (old) replaced.push(old)
        entries.set(id, {
          ...row,
          source,
          table: list.name,
          pathId: list.pathId,
          range: list.range,
        })
      }
    }
  }
  return { entries, replaced, resolve: (item: ItemKey) => entries.get(key(item)) }
}
