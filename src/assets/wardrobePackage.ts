import { readManifest } from './manifest'
import { embeddedTable, readZipDirectory } from './zip'
import { readZipEntry } from './zipContent'
import { libraryPath } from '../formats/kk/pluginList'
import { readWardrobeList } from '../formats/kk/wardrobeList'
import type { WardrobeMask } from '../formats/kk/wardrobeGarment'
import type { ByteSource, Span } from '../io/source'

export interface WardrobeMember {
  readonly kind: 'bundle' | 'image'
  readonly ordinal: number
  readonly offset: number
  readonly record: Span
  readonly path: string
}

export interface WardrobeTarget {
  readonly bundle: string
  readonly asset: string
  /** Selected archive path. The original bundle and object names stay intact. */
  readonly path?: string
  readonly ordinals: readonly number[]
  readonly member?: WardrobeMember
  readonly issue?: string
}

const sheet = /^abdata\/list\/characustom.*\.csv$/i

export function wardrobeImagePath(path: string, asset: string) {
  return path.replace(/\.unity3d/gi, '') + '/' + asset + '.png'
}

export type WardrobeUsage = 'main' | 'thumbnail' | WardrobeMask

export function wardrobeTexture(category: number, usage: WardrobeUsage) {
  return usage !== 'main' || category === 430 || category === 431
}

/** Index registration data only. Main and thumbnail bundles can have
 * different availability, and neither is opened to read the table. */
export async function readWardrobePackage(source: ByteSource, signal?: AbortSignal) {
  const directory = await readZipDirectory(source, signal)
  const manifest = await readManifest(source, directory, signal)
  if (!manifest) throw new Error('Missing wardrobe package manifest')
  const byPath = new Map<string, number[]>()
  const tables = []
  let total = 0
  for (const [ordinal, entry] of directory.entries.entries()) {
    if (entry.directory) continue
    const path = entry.name.replaceAll('\\', '/')
    if (sheet.test(path)) {
      total += entry.size
      if (entry.size > 8 * 1024 * 1024 || total > 32 * 1024 * 1024 || tables.length >= 4096)
        throw new RangeError('Oversized wardrobe package lists')
      tables.push({ ordinal, entry: embeddedTable(entry), path })
    }
    const group = byPath.get(path) ?? []
    group.push(ordinal)
    byPath.set(path, group)
  }

  const lists = []
  const issues = []
  let rows = 0
  let cells = 0
  for (const { ordinal, entry, path } of tables) {
    const bytes = await readZipEntry(source, entry, signal)
    signal?.throwIfAborted()
    const table = { ordinal, path, record: entry.record }
    let list
    try {
      list = readWardrobeList(bytes)
    } catch (error) {
      if (!(error instanceof Error) || error instanceof RangeError) throw error
      issues.push({ ...table, message: error.message })
      continue
    }
    if (!list) continue
    rows += list.rows.length
    cells += list.cells
    if (rows > 100000 || cells > 2000000) throw new RangeError('Oversized wardrobe package tables')
    const { category, columns } = list
    const keys = new Map<string, number>()
    for (const [index, column] of columns.entries()) keys.set(column, keys.has(column) ? -1 : index)
    function target(fields: string[], ab: string, key: string, texture: boolean): WardrobeTarget {
      const file = keys.get(ab)
      const name = keys.get(key)
      const bundle = fields[file ?? -1] ?? ''
      const asset = fields[name ?? -1] ?? ''
      const values = { bundle, asset, ordinals: [] }
      if (file === -1 || name === -1) return { ...values, issue: 'Ambiguous wardrobe columns' }
      if ([bundle, asset].some((v) => !v.trim() || v === '0' || v === '-'))
        return { ...values, issue: 'Incomplete wardrobe target' }
      let path
      try {
        path = 'abdata/' + libraryPath(bundle)
      } catch {
        return { ...values, issue: 'Invalid wardrobe bundle path' }
      }
      // The texture hook checks a loose image first, including when a real
      // bundle also exists. Model and accessory prefabs never take this path.
      let kind: WardrobeMember['kind'] = 'bundle'
      if (texture) {
        const image = wardrobeImagePath(path, asset)
        if (byPath.has(image)) {
          path = libraryPath(image)
          kind = 'image'
        }
      }
      const ordinals = byPath.get(path) ?? []
      const result = { bundle, asset, path, ordinals }
      if (!ordinals.length) return { ...result, issue: 'Missing wardrobe bundle in package' }
      if (ordinals.length > 1)
        return {
          ...result,
          issue: kind === 'image' ? 'Ambiguous wardrobe image' : 'Ambiguous wardrobe bundle',
        }
      const ordinal = ordinals[0]!
      const member = directory.entries[ordinal]!
      if (member.issue) return { ...result, issue: member.issue }
      return {
        ...result,
        member: { kind, path, ordinal, offset: member.localOffset, record: member.record },
      }
    }
    const entries = list.rows.map((row) => ({
      ...row,
      name: row.fields[keys.get('Name') ?? -1] ?? '',
      main: wardrobeTexture(category, 'main')
        ? target(row.fields, 'MainTexAB', 'MainTex', true)
        : target(row.fields, 'MainAB', 'MainData', false),
      thumbnail: target(row.fields, 'ThumbAB', 'ThumbTex', true),
    }))
    lists.push({ ...table, ...list, rows: entries })
  }
  return { manifest, lists, issues }
}

export type WardrobePackage = Awaited<ReturnType<typeof readWardrobePackage>>
export type WardrobeTable = WardrobePackage['lists'][number]
export type WardrobeRow = WardrobeTable['rows'][number]
