import { AssetIndex, type AssetEntry, type AssetPackage, type AssetRef } from './index'
import { assertOrigin } from '../io/source'
import { wardrobeLinks, type Wardrobe } from '../formats/kk/wardrobeLinks'
import type { CharacterResolver } from '../formats/kk/resolver'
import type { WardrobePackage, WardrobeRow, WardrobeTable } from './wardrobePackage'
import {
  wardrobeKey,
  wardrobeMigrations,
  type WardrobeKey,
  type WardrobeMigration,
} from './wardrobeMigrations'

export interface WardrobeRegistration {
  readonly source: AssetPackage
  readonly table: WardrobeTable
  readonly row: WardrobeRow
}

export interface WardrobeResolution {
  readonly status: 'registered' | 'unavailable' | 'ambiguous' | 'missing' | 'conflict'
  readonly candidates: readonly WardrobeRegistration[]
  readonly migrations: readonly WardrobeMigration[]
  readonly alternatives?: readonly WardrobeMigration[]
  readonly reason?:
    | 'package'
    | 'category'
    | 'slot'
    | 'identity'
    | 'unlabelled'
    | 'cycle'
    | 'migration'
    | 'duplicate'
    | 'member'
  readonly message?: string
}

type Selector = Omit<AssetRef, 'kind' | keyof WardrobeKey>

/** Registration is evidence for one package member. Decoding the object in
 * that bundle and following external references are separate operations. */
export class WardrobeIndex {
  readonly #index = new AssetIndex()
  readonly #rows = new WeakMap<AssetEntry, WardrobeRegistration>()
  readonly #incomplete = new Map<string, WardrobeRegistration[]>()
  readonly #categories = new Map<string, Set<number>>()
  readonly #migrations: ReturnType<typeof wardrobeMigrations>

  constructor(packages: readonly WardrobePackage[]) {
    for (const { manifest, lists, issues } of packages) {
      const { package: source, guid } = manifest
      if (this.#index.get(source.token)) throw new Error('Duplicate wardrobe source')
      if (source.guid !== guid || (source.manifestVersion ?? '') !== manifest.version)
        throw new Error('Mismatched wardrobe manifest')
      if (issues.length) throw new Error('Unreadable wardrobe table: ' + issues[0]!.path)
      const entries: AssetEntry[] = []
      const registrations: WardrobeRegistration[] = []
      const categories = this.#categories.get(guid) ?? new Set<number>()
      this.#categories.set(guid, categories)
      for (const table of lists) {
        assertOrigin(source, table.record)
        const { category } = table
        categories.add(category)
        for (const row of table.rows) {
          const { main, thumbnail, slot } = row
          for (const target of [main, thumbnail])
            if (target.member) assertOrigin(source, target.member.record)
          const registration = { source, table, row }
          if (!main.path) {
            // Keep a malformed registration visible so that another row or
            // a migration cannot silently take its place.
            const key = wardrobeKey({ guid, category, slot })
            const group = this.#incomplete.get(key) ?? []
            group.push(registration)
            this.#incomplete.set(key, group)
            continue
          }
          entries.push({ kind: 'sideloader', category, slot, path: main.bundle, name: main.asset })
          registrations.push(registration)
        }
      }
      this.#index.upsert({ ...source, entries })
      this.#index
        .get(source.token)!
        .entries.forEach((entry, i) => this.#rows.set(entry, registrations[i]!))
    }
    this.#migrations = wardrobeMigrations(packages.map((p) => p.manifest))
  }

  resolve(original: WardrobeKey, selectors: Selector = {}): WardrobeResolution {
    const migrations: WardrobeMigration[] = []
    const visited = new Set<string>()
    let key = original
    for (;;) {
      const id = wardrobeKey(key)
      const result = this.#index.resolve({
        ...selectors,
        kind: 'sideloader',
        guid: key.guid,
        category: key.category,
        slot: key.slot,
      })
      const candidates = (
        result.status === 'resolved' ? [result.candidate] : result.candidates
      ).map(({ entry }) => this.#rows.get(entry)!)
      const incomplete = this.#incomplete.get(id) ?? []
      candidates.push(...incomplete)
      // A stale path or source selection cannot turn an existing registration
      // into a missing slot and activate a migration to another package.
      if (!candidates.length && (selectors.path || selectors.token || selectors.name)) {
        const original = this.#index.resolve({
          kind: 'sideloader',
          guid: key.guid,
          category: key.category,
          slot: key.slot,
        })
        if (original.status !== 'missing') {
          const located =
            original.status === 'resolved' ? [original.candidate] : original.candidates
          return {
            status: 'conflict',
            reason: 'identity',
            migrations,
            candidates: located.map(({ entry }) => this.#rows.get(entry)!),
            message: 'Wardrobe registration does not match the selected source or object',
          }
        }
      }
      if (result.status === 'conflict' || (!key.guid.trim() && result.status !== 'resolved'))
        return {
          status: 'conflict',
          reason: key.guid.trim() ? 'identity' : 'unlabelled',
          migrations,
          candidates,
          message: result.status === 'conflict' ? result.message : 'Unpinned wardrobe package',
        }
      if (candidates.length > 1)
        return {
          status: 'ambiguous',
          reason: 'duplicate',
          migrations,
          candidates,
          message: 'Multiple wardrobe registrations',
        }
      if (candidates.length) {
        const { main } = candidates[0]!.row
        return main.member
          ? { status: 'registered', candidates, migrations }
          : {
              status: 'unavailable',
              reason: 'member',
              candidates,
              migrations,
              message: main.issue ?? 'Missing wardrobe member',
            }
      }
      if (visited.has(id))
        return {
          status: 'conflict',
          reason: 'cycle',
          migrations,
          candidates,
          message: 'Wardrobe migration cycle',
        }
      visited.add(id)
      const alternatives = this.#migrations(key)
      if (alternatives.length > 1)
        return {
          status: 'conflict',
          reason: 'migration',
          migrations,
          candidates,
          alternatives,
          message: 'Conflicting wardrobe migrations',
        }
      const step = alternatives[0]
      if (!step) {
        const categories = this.#categories.get(key.guid)
        const reason = !categories ? 'package' : !categories.has(key.category) ? 'category' : 'slot'
        return {
          status: 'missing',
          reason,
          migrations,
          candidates,
          message: 'Missing wardrobe ' + reason + ' for ' + id,
        }
      }
      migrations.push(step)
      key = step.target
    }
  }

  inspect(wardrobe: Wardrobe, resolvers: readonly CharacterResolver[]) {
    const cache = new Map<string, WardrobeResolution>()
    return wardrobeLinks(wardrobe, resolvers).map((link) => {
      if (link.status !== 'matched') return link
      const { guid, slot } = link.reference
      const key = { guid, slot, category: link.field.category }
      const id = wardrobeKey(key)
      const resolution = cache.get(id) ?? this.resolve(key)
      cache.set(id, resolution)
      return { ...link, resolution }
    })
  }
}
