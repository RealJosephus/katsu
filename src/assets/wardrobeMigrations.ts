import type { ManifestMigration, ZipManifest } from './manifest'
import { wardrobeCategory } from '../formats/kk/wardrobeList'

export interface WardrobeKey {
  readonly guid: string
  readonly category: number
  readonly slot: number
}

export interface WardrobeMigration {
  readonly source: ZipManifest['package']
  readonly rule: ManifestMigration
  readonly target: WardrobeKey
}

const categories = new Map<string, number>()
for (const [first, symbols] of [
  [105, 'co_top co_bot co_bra co_shorts co_gloves co_panst co_socks co_shoes'],
  [121, 'ao_hair ao_head ao_face ao_neck ao_body ao_waist ao_leg ao_arm ao_hand ao_kokan'],
  [200, 'cpo_sailor_a cpo_sailor_b cpo_sailor_c'],
  [210, 'cpo_jacket_a cpo_jacket_b cpo_jacket_c'],
  [430, 'mt_pattern mt_emblem'],
] as const)
  symbols.split(' ').forEach((symbol, i) => categories.set(symbol, first + i))

function id(value: string) {
  if (/^\d+$/.test(value) && Number(value) <= 0x7fffffff) return Number(value)
}

export function wardrobeKey({ guid, category, slot }: WardrobeKey) {
  return JSON.stringify([guid, category, slot])
}

type Declaration = Pick<WardrobeMigration, 'source' | 'rule'>

/** Compile only unconditional replacements in the same category. Strip rules,
 * opt-in changes and other asset domains remain on their source manifests. */
export function wardrobeMigrations(manifests: Iterable<ZipManifest>) {
  const aliases = new Map<string, Declaration[]>()
  const exact = new Map<string, Declaration[]>()
  for (const { package: source, migrations } of manifests) {
    for (const rule of migrations) {
      if (!rule.guidOld || !rule.guidNew || (rule.optional && !/^false$/i.test(rule.optional)))
        continue
      if (rule.migrationType === 'MigrateAll' && !rule.categoryNew) {
        const group = aliases.get(rule.guidOld) ?? []
        group.push({ source, rule })
        aliases.set(rule.guidOld, group)
      } else if (rule.migrationType === 'Migrate') {
        const category = categories.get(rule.category) ?? id(rule.category)
        const slot = id(rule.idOld)
        if (
          category === undefined ||
          !wardrobeCategory(category) ||
          slot === undefined ||
          id(rule.idNew) === undefined
        )
          continue
        if (
          rule.categoryNew &&
          (categories.get(rule.categoryNew) ?? id(rule.categoryNew)) !== category
        )
          continue
        const key = wardrobeKey({ guid: rule.guidOld, category, slot })
        const group = exact.get(key) ?? []
        group.push({ source, rule })
        exact.set(key, group)
      }
    }
  }
  return (key: WardrobeKey): WardrobeMigration[] => {
    const group = exact.get(wardrobeKey(key)) ?? aliases.get(key.guid) ?? []
    return group.map(({ source, rule }) => ({
      source,
      rule,
      target: {
        guid: rule.guidNew,
        category: key.category,
        slot: rule.migrationType === 'MigrateAll' ? key.slot : Number(rule.idNew),
      },
    }))
  }
}
