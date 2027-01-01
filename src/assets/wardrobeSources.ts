import { libraryPath } from '../formats/kk/pluginList'
import { garmentMask, type WardrobeMask } from '../formats/kk/wardrobeGarment'
import {
  wardrobeDefault,
  wardrobeModelName,
  type AccessorySettings,
} from '../formats/kk/wardrobeDetail'
import { assertOrigin, type Origin } from '../io/source'
import { matchBundleExports, type BundleExports, type BundleObjectRef } from './bundleObject'
import type { AssetPackage } from './records'
import type { KKProfile } from './kkProfile'
import type { WardrobeRegistration } from './wardrobeIndex'
import {
  wardrobeImagePath,
  wardrobeTexture,
  type WardrobeMember,
  type WardrobeTarget,
  type WardrobeUsage,
} from './wardrobePackage'
import type { ZipEntry } from './zip'

export interface WardrobeArchive {
  readonly source: AssetPackage
  readonly members: readonly Pick<
    ZipEntry,
    'name' | 'directory' | 'issue' | 'localOffset' | 'record'
  >[]
}

export interface WardrobeProvider {
  readonly source: Origin & Pick<AssetPackage, 'guid' | 'manifestVersion' | 'digest'>
  readonly path: string
  /** Absent for an explicitly selected base file. */
  readonly member?: WardrobeMember
  readonly issue?: string
}

export type WardrobeBinding = {
  readonly provider: WardrobeProvider
} & (
  | { readonly kind: 'image' }
  | ({ readonly kind: 'bundle'; readonly classId: 1 | 28 } & BundleObjectRef)
)

/** A source can still contain several matching keys or archive records. */
export type WardrobeSelection = Origin | WardrobeBinding

function sameMember(a: WardrobeMember | undefined, b: WardrobeMember | undefined) {
  if (!a || !b) return a === b
  return (
    a.path === b.path &&
    a.ordinal === b.ordinal &&
    a.offset === b.offset &&
    a.kind === b.kind &&
    a.record.token === b.record.token &&
    a.record.version === b.record.version &&
    a.record.size === b.record.size &&
    a.record.offset === b.record.offset &&
    a.record.length === b.record.length
  )
}

function sameProvider(provider: WardrobeProvider, selected: WardrobeProvider) {
  const { source } = selected
  // A labeled package may gain a digest after the initial scan. A digest
  // already pinned by a choice, however, must still match.
  return (
    provider.path === selected.path &&
    source.guid === provider.source.guid &&
    source.manifestVersion === provider.source.manifestVersion &&
    (source.digest === provider.source.digest ||
      (source.digest === undefined && !!source.guid?.trim())) &&
    sameMember(provider.member, selected.member)
  )
}

export interface WardrobeLookup {
  readonly target: WardrobeTarget | null
  readonly status: 'missing' | 'ambiguous' | 'resolved' | 'unavailable' | 'suppressed'
  readonly assetName: string
  readonly defaultSlot?: 0
  readonly reason?: 'path' | 'object' | 'registration' | 'selection' | 'unreadable'
  readonly path: string
  readonly candidates: readonly WardrobeBinding[]
  readonly failures: readonly { provider: WardrobeProvider; message: string }[]
}

export interface WardrobeOptions {
  /** Omit to inspect a registration independently of a character. */
  readonly sex?: 0 | 1
  readonly detail?: 'high' | 'low'
  readonly accessories?: AccessorySettings
  readonly profile?: KKProfile
}

type Inspect = (provider: WardrobeProvider, signal: AbortSignal) => Promise<BundleExports>

/** A fixed set of library snapshots. The registration owner and the file
 * exporting its target can be different sources, even for the same PathID. */
export class WardrobeSources {
  readonly #archives = new Map<string, WardrobeArchive>()
  readonly #paths = new Map<string, WardrobeProvider[]>()
  readonly #inspect: Inspect
  readonly #options: WardrobeOptions
  readonly #cache = new Map<WardrobeProvider, { directory: BundleExports; cost: number }>()
  #cost = 0

  constructor(
    archives: readonly WardrobeArchive[],
    base: readonly { path: string; source: Origin }[],
    inspect: Inspect,
    options: WardrobeOptions = {},
  ) {
    if (options.profile && options.profile.host !== 'Koikatu')
      throw new Error('Expected a Koikatu Maker profile')
    this.#options = options
    this.#inspect = inspect
    const tokens = new Set<string>()
    const add = (provider: WardrobeProvider) => {
      const group = this.#paths.get(provider.path) ?? []
      group.push(provider)
      this.#paths.set(provider.path, group)
    }
    for (const archive of archives) {
      const { source, members } = archive
      if (tokens.has(source.token)) throw new Error('Duplicate wardrobe source')
      tokens.add(source.token)
      this.#archives.set(source.token, archive)
      for (const [ordinal, entry] of members.entries()) {
        if (entry.directory) continue
        const path = entry.name.replaceAll('\\', '/')
        if (!path.startsWith('abdata/')) continue
        assertOrigin(source, entry.record)
        const member: WardrobeMember = {
          kind: path.endsWith('.png') ? 'image' : 'bundle',
          ordinal,
          path,
          offset: entry.localOffset,
          record: entry.record,
        }
        const issue =
          entry.issue ??
          (!source.guid?.trim() && !source.digest ? 'Unpinned wardrobe package' : undefined)
        add({ source, path, member, ...(issue && { issue }) })
      }
    }
    for (const { path, source } of base) {
      if (tokens.has(source.token)) throw new Error('Duplicate wardrobe source')
      tokens.add(source.token)
      const relative = libraryPath(path)
      if (!relative.startsWith('abdata/') || relative.endsWith('.png'))
        throw new Error('Expected base bundle under abdata')
      const { token, version, size } = source
      add({ source: { token, version, size }, path: relative })
    }
  }

  // Bound retained keys as well as the number of records. A failed or
  // cancelled read never populates the cache or affects another caller.
  async #directory(provider: WardrobeProvider, signal: AbortSignal) {
    const cached = this.#cache.get(provider)
    if (cached) {
      this.#cache.delete(provider)
      this.#cache.set(provider, cached)
      return cached.directory
    }
    const directory = await this.#inspect(provider, signal)
    signal.throwIfAborted()
    const budget = 4 * 1024 * 1024
    const cost = 128 + directory.entries.reduce((n, e) => n + 64 + e.key.length * 2, 0)
    if (cost <= budget && !this.#cache.has(provider)) {
      while (this.#cost + cost > budget) {
        const oldest = this.#cache.keys().next().value!
        this.#cost -= this.#cache.get(oldest)!.cost
        this.#cache.delete(oldest)
      }
      this.#cache.set(provider, { directory, cost })
      this.#cost += cost
    }
    return directory
  }

  // Mask names depend on the active detail profile. Bind a same-package
  // image or bundle at lookup time, preserving duplicate and broken members.
  #maskTarget(
    { source, table, row }: WardrobeRegistration,
    usage: WardrobeMask,
  ): WardrobeTarget | null {
    const { detail, profile, sex } = this.#options
    const request = garmentMask(
      table.category,
      table.columns,
      row.fields,
      usage,
      detail,
      profile?.forceHighPoly,
      sex,
    )
    if (!request) return null
    const { bundle, asset } = request
    if (!asset.trim() || asset === '-' || !bundle.trim() || bundle === '-')
      return { ...request, ordinals: [], issue: 'Incomplete wardrobe mask' }
    let path: string, image: string
    try {
      path = 'abdata/' + libraryPath(bundle)
      image = libraryPath(wardrobeImagePath(path, asset))
    } catch {
      return { ...request, ordinals: [], issue: 'Invalid wardrobe mask path' }
    }
    const own = (path: string) =>
      (this.#paths.get(path) ?? []).filter((p) => p.source.token === source.token)
    let local = own(image)
    if (local.length) path = image
    else local = own(path)
    const ordinals = local.map((p) => p.member!.ordinal)
    const target = { ...request, path, ordinals }
    if (!local.length) return target
    if (local.length > 1) return { ...target, issue: 'Ambiguous wardrobe mask' }
    const provider = local[0]!
    if (provider.issue) return { ...target, issue: provider.issue }
    return { ...target, member: provider.member! }
  }

  async resolve(
    registration: WardrobeRegistration,
    usage: WardrobeUsage,
    signal: AbortSignal,
    selection?: WardrobeSelection,
  ): Promise<WardrobeLookup> {
    signal.throwIfAborted()
    const { source, table, row } = registration
    const archive = this.#archives.get(source.token)
    if (!archive) throw new Error('Missing wardrobe owner')
    assertOrigin(archive.source, source)
    assertOrigin(source, table.record)
    const sheet = archive.members[table.ordinal]
    if (
      archive.source.guid !== source.guid ||
      archive.source.manifestVersion !== source.manifestVersion ||
      !table.rows.includes(row) ||
      !sheet ||
      sheet.name.replaceAll('\\', '/') !== table.path ||
      sheet.record.offset !== table.record.offset ||
      sheet.record.length !== table.record.length
    )
      throw new Error('Mismatched wardrobe registration')
    const target =
      usage === 'main' || usage === 'thumbnail' ? row[usage] : this.#maskTarget(registration, usage)
    const candidates: WardrobeBinding[] = []
    const failures: { provider: WardrobeProvider; message: string }[] = []
    if (!target)
      return { target, status: 'suppressed', assetName: '', path: '', candidates, failures }
    const texture = wardrobeTexture(table.category, usage)
    const { detail, accessories, profile, sex } = this.#options
    const fallback = texture
      ? undefined
      : wardrobeDefault(table.category, table.columns, row.fields, sex)
    const assetName = texture
      ? target.asset
      : wardrobeModelName(
          table.category,
          table.columns,
          row.fields,
          fallback?.asset ?? target.asset,
          detail,
          accessories,
          profile?.forceHighPoly,
        )
    const result = {
      target,
      candidates,
      failures,
      assetName: assetName ?? target.asset,
      ...(fallback && { defaultSlot: fallback.slot }),
    }
    if (assetName === undefined) return { ...result, status: 'suppressed', path: target.path ?? '' }
    const requested = fallback?.path ?? target.path
    if (!requested || (!fallback && !target.member && target.ordinals.length))
      return { ...result, status: 'unavailable', reason: 'registration', path: target.path ?? '' }
    const classId = texture ? 28 : 1
    let path = libraryPath(requested)
    let providers = this.#paths.get(path) ?? []
    if (fallback) {
      // The stock default is never taken from a same-named archive member.
      providers = providers.filter((p) => !p.member)
    } else if (target.member) {
      // An explicit local binding must not be repaired by an unrelated copy.
      const member = target.member
      assertOrigin(source, member.record)
      providers = providers.filter(
        (p) => p.source.token === source.token && sameMember(p.member, member),
      )
      if (providers.length !== 1) throw new Error('Mismatched wardrobe member')
    } else if (texture) {
      const image = wardrobeImagePath(path, target.asset)
      if (this.#paths.has(image)) {
        path = libraryPath(image)
        providers = this.#paths.get(path)!
      }
    }
    const chosen = selection && 'provider' in selection ? selection : undefined
    if (selection) {
      const origin = 'provider' in selection ? selection.provider.source : selection
      providers = providers.filter(
        (p) => p.source.token === origin.token && (!chosen || sameProvider(p, chosen.provider)),
      )
      if (!providers.length) return { ...result, status: 'unavailable', reason: 'selection', path }
      for (const provider of providers) assertOrigin(provider.source, origin)
    }
    if (!providers.length) return { ...result, status: 'missing', reason: 'path', path }
    for (const provider of providers) {
      signal.throwIfAborted()
      if (provider.issue) {
        failures.push({ provider, message: provider.issue })
        continue
      }
      if (provider.member?.kind === 'image') {
        if (!texture) throw new Error('Expected a wardrobe prefab bundle')
        if (chosen && chosen.kind !== 'image') continue
        candidates.push({ kind: 'image', provider })
        continue
      }
      try {
        const { entries, ordinal } = await this.#directory(provider, signal)
        signal.throwIfAborted()
        if (
          chosen &&
          (chosen.kind !== 'bundle' || chosen.ordinal !== ordinal || chosen.classId !== classId)
        )
          continue
        for (const binding of matchBundleExports(
          entries,
          assetName,
          classId,
          chosen?.kind === 'bundle' ? chosen : undefined,
        )) {
          candidates.push({ kind: 'bundle', provider, ordinal, classId, ...binding })
        }
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof Error) || error.name === 'AbortError') throw error
        failures.push({ provider, message: error.message })
      }
    }
    if (failures.length) return { ...result, status: 'unavailable', reason: 'unreadable', path }
    if (chosen && !candidates.length)
      return { ...result, status: 'unavailable', reason: 'selection', path }
    if (!candidates.length) return { ...result, status: 'missing', reason: 'object', path }
    return { ...result, status: candidates.length === 1 ? 'resolved' : 'ambiguous', path }
  }
}
