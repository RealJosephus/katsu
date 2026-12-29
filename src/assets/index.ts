import { assertOrigin, type ByteSource } from '../io/source'
import {
  copyRef,
  keys,
  matchesSource,
  refKey,
  requiresPin,
  sameLocator,
  selectors,
  snapshot,
  type AssetPackage,
  type AssetRef,
  type Candidate,
  type Migration,
} from './records'

export type {
  AssetEntry,
  AssetKind,
  AssetPackage,
  AssetRef,
  Candidate,
  ControlTarget,
  Migration,
} from './records'

interface Resolution {
  readonly reference: AssetRef
  readonly migrations: readonly Migration[]
  readonly revision: number
}

interface Unresolved extends Resolution {
  readonly status: 'missing' | 'ambiguous' | 'conflict'
  readonly message: string
  readonly candidates: readonly Candidate[]
}

export interface DependencyDiagnostic extends Unresolved {
  readonly owners: readonly string[]
}

export type AssetResolution =
  Unresolved | (Resolution & { readonly status: 'resolved'; readonly candidate: Candidate })

export interface Dependency {
  readonly owner: string
  readonly reference: AssetRef
}

interface Watch {
  readonly token: string
  readonly reference: AssetRef
  readonly selectors: readonly string[]
}

interface Registration {
  source: AssetPackage
  candidates: Candidate[]
  watches: Watch[]
}

function register<T>(table: Map<string, Set<T>>, key: string, value: T, add: boolean) {
  const set = table.get(key)
  if (add) {
    if (set) set.add(value)
    else table.set(key, new Set([value]))
  } else {
    set?.delete(value)
    if (!set?.size) table.delete(key)
  }
}

function label(ref: AssetRef) {
  return ref.path ?? ref.name ?? ref.token ?? [ref.guid, ref.category, ref.slot].join('/')
}

/** Source metadata and reverse edges only. File handles and decoded resources stay with their owners. */
export class AssetIndex {
  readonly #sources = new Map<string, Registration>()
  readonly #lookup = new Map<string, Set<Candidate>>()
  readonly #reverse = new Map<string, Set<Watch>>()
  readonly #migrations = new Map<string, Migration>()
  #revision = 0

  constructor(migrations: readonly Migration[] = []) {
    for (const migration of migrations) {
      const from = copyRef(migration.from)
      const to = copyRef(migration.to)
      for (const ref of [from, to]) {
        if (requiresPin(ref) && (!ref.token || !ref.digest))
          throw new Error('Migration requires the unlabelled source token and digest')
      }
      const key = refKey(from)
      if (from.kind !== to.kind || this.#migrations.has(key)) {
        throw new Error('Conflicting migration for ' + label(from))
      }
      this.#migrations.set(key, Object.freeze({ from, to }))
    }
  }

  get revision() {
    return this.#revision
  }

  get(token: string) {
    return this.#sources.get(token)?.source
  }

  resolve(reference: AssetRef): AssetResolution {
    const migrations: Migration[] = []
    const result = { reference: copyRef(reference), revision: this.revision, migrations }
    let ref = result.reference
    const visited = new Set<string>()
    for (;;) {
      const key = refKey(ref)
      const bucket = this.#lookup.get(keys(ref)[0]!)
      const located = bucket ? [...bucket].filter((entry) => sameLocator(ref, entry)) : []
      const candidates = located.filter((entry) => matchesSource(ref, entry))
      if (candidates.length === 1)
        return { ...result, status: 'resolved', candidate: candidates[0]! }
      if (candidates.length > 1)
        return {
          ...result,
          status: 'ambiguous',
          candidates,
          message: 'Multiple matches for ' + label(ref),
        }
      if (visited.has(key))
        return {
          ...result,
          status: 'conflict',
          candidates,
          message: 'Migration cycle for ' + label(ref),
        }
      visited.add(key)
      const migration = this.#migrations.get(key)
      if (!migration) {
        if (located.length) {
          const anonymous =
            (!ref.token || !ref.digest) &&
            (requiresPin(ref) || located.every(({ source }) => source.guid?.trim() === ''))
          return {
            ...result,
            status: 'conflict',
            candidates: located,
            message: anonymous
              ? 'An unlabelled mod requires its source token and digest: ' + label(ref)
              : 'No matching identity or content version for ' + label(ref),
          }
        }
        return {
          ...result,
          status: 'missing',
          candidates,
          message: 'Missing ' + ref.kind + ' asset: ' + label(ref),
        }
      }
      migrations.push(migration)
      ref = migration.to
    }
  }

  /** Follow dependencies per instance. A shared missing asset has one issue and all its owners. */
  inspect(roots: readonly Dependency[]) {
    const pending = [...roots]
    const results = new Map<string, { resolution: AssetResolution; owners: Set<string> }>()
    for (const { owner, reference } of pending) {
      const key = refKey(reference)
      let row = results.get(key)
      if (!row) {
        row = { resolution: this.resolve(reference), owners: new Set() }
        results.set(key, row)
      }
      if (row.owners.has(owner)) continue
      row.owners.add(owner)
      if (row.resolution.status === 'resolved') {
        for (const dependency of row.resolution.candidate.entry.dependencies ?? []) {
          pending.push({ owner, reference: dependency })
        }
      }
    }
    const diagnostics: DependencyDiagnostic[] = []
    const assets: Array<Resolution & { candidate: Candidate; owners: readonly string[] }> = []
    for (const { resolution, owners } of results.values()) {
      if (resolution.status === 'resolved') assets.push({ ...resolution, owners: [...owners] })
      else diagnostics.push({ ...resolution, owners: [...owners] })
    }
    return { revision: this.revision, assets, diagnostics }
  }

  /** Return direct and transitive consumers, including ambiguous references a removal could resolve. */
  dependents(token: string) {
    const visited = new Set([token])
    for (const current of visited) {
      for (const candidate of this.#sources.get(current)?.candidates ?? []) {
        for (const key of selectors(candidate)) {
          for (const watch of this.#reverse.get(key) ?? []) {
            if (visited.has(watch.token)) continue
            const result = this.resolve(watch.reference)
            const matches = result.status === 'resolved' ? [result.candidate] : result.candidates
            if (matches.includes(candidate)) visited.add(watch.token)
          }
        }
      }
    }
    visited.delete(token)
    return [...visited]
  }

  upsert(source: AssetPackage) {
    return this.#commit([this.#prepare(source)], [])
  }

  remove(token: string) {
    return this.#commit([], [token])
  }

  /** Scan only new versions. Omission from a partial directory listing never removes a file. */
  async scan(
    files: Iterable<ByteSource> | AsyncIterable<ByteSource>,
    describe: (file: ByteSource, signal?: AbortSignal) => Promise<AssetPackage>,
    signal?: AbortSignal,
  ) {
    const revision = this.revision
    const staged: Registration[] = []
    const seen = new Set<string>()
    for await (const file of files) {
      signal?.throwIfAborted()
      if (seen.has(file.token)) throw new Error('Duplicate asset source: ' + file.token)
      seen.add(file.token)
      const prior = this.get(file.token)
      if (prior?.version === file.version) {
        assertOrigin(file, prior)
        continue
      }
      const source = await describe(file, signal)
      assertOrigin(file, source)
      staged.push(this.#prepare(source))
    }
    signal?.throwIfAborted()
    if (this.revision !== revision) throw new Error('Asset library changed during scan')
    return this.#commit(staged, [])
  }

  #prepare(data: AssetPackage): Registration {
    const source = snapshot(data)
    const watches: Watch[] = []
    const candidates = source.entries.map((entry) => {
      for (const reference of entry.dependencies ?? []) {
        // A missing dependency may return under either the original or the migrated locator.
        const seen = new Set<string>()
        const watchKeys: string[] = []
        let ref: AssetRef | undefined = reference
        while (ref && !seen.has(refKey(ref))) {
          const key = refKey(ref)
          seen.add(key)
          watchKeys.push(keys(ref)[0]!)
          ref = this.#migrations.get(key)?.to
        }
        watches.push({ token: source.token, reference, selectors: watchKeys })
      }
      return Object.freeze({ source, entry })
    })
    return { source, candidates, watches }
  }

  #commit(updates: readonly Registration[], removed: readonly string[]) {
    const changed = new Set(removed.filter((token) => this.#sources.has(token)))
    for (const { source } of updates) {
      const old = this.get(source.token)
      if (old?.version === source.version) {
        assertOrigin(old, source)
        if (old.digest && old.digest !== source.digest)
          throw new Error('Content changed without a new source version')
      }
      changed.add(source.token)
    }
    const affected = new Set(changed)
    const collect = () => {
      for (const token of changed) {
        for (const consumer of this.dependents(token)) affected.add(consumer)
      }
    }
    collect()
    for (const token of changed) {
      const old = this.#sources.get(token)
      if (old) this.#register(old, false)
      this.#sources.delete(token)
    }
    for (const item of updates) {
      this.#sources.set(item.source.token, item)
      this.#register(item, true)
    }
    if (changed.size) this.#revision++
    collect()
    return { revision: this.revision, changed: [...changed], affected: [...affected] }
  }

  #register({ candidates, watches }: Registration, add: boolean) {
    for (const candidate of candidates) {
      for (const key of selectors(candidate)) register(this.#lookup, key, candidate, add)
    }
    for (const watch of watches) {
      for (const key of watch.selectors) register(this.#reverse, key, watch, add)
    }
  }
}
