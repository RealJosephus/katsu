import { assertOrigin, type ByteSource, type Origin } from '../io/source'
import { connect, discard, publish, restore, stage } from './database'
import { AssetIndex, type AssetResolution, type Dependency } from './index'
import { snapshot, type AssetPackage, type AssetRef, type Migration } from './records'

interface LibraryOptions {
  readonly batchSize?: number
  readonly migrations?: readonly Migration[]
  readonly signal?: AbortSignal
}

interface UpdateOptions {
  readonly remove?: readonly string[]
  readonly signal?: AbortSignal
}

type Sources<T> = Iterable<T> | AsyncIterable<T>
type Describe<T> = (source: T, signal: AbortSignal) => AssetPackage | Promise<AssetPackage>

// Directory iterators may keep waiting after a cancellation. A late value still
// encounters the aborted signal before it can stage another batch.
function waitForInput(operation: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

/** Rebuild the lookup and reverse edges from metadata only, without opening source files. */
export async function openAssetLibrary(name: string, options: LibraryOptions = {}) {
  const { batchSize = 64, migrations, signal } = options
  if (!name.trim()) throw new Error('Empty asset library name')
  if (!Number.isSafeInteger(batchSize) || batchSize < 1)
    throw new RangeError('Invalid asset batch size')
  const index = new AssetIndex(migrations)
  const lifetime = new AbortController()
  const db = await connect(name, signal)
  let busy = false
  function close() {
    lifetime.abort()
    if (!busy) db.close()
  }
  db.onversionchange = close
  db.onclose = close
  const opening = signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal
  const state = await restore(db, batchSize, (source) => index.upsert(source), opening).catch(
    (error) => {
      close()
      throw error
    },
  )

  // The in-memory index increments once per upsert during restore. Public reports
  // use the durable revision shared by all readers of the same commit.
  function resolve(reference: AssetRef): AssetResolution {
    return { ...index.resolve(reference), revision: state.revision }
  }

  function inspect(roots: readonly Dependency[]) {
    const { assets, diagnostics } = index.inspect(roots)
    const { revision } = state
    return {
      revision,
      assets: assets.map((row) => ({ ...row, revision })),
      diagnostics: diagnostics.map((row) => ({ ...row, revision })),
    }
  }

  async function update<T extends Origin>(
    sources: Sources<T>,
    describe: Describe<T>,
    skipUnchanged: boolean,
    options: UpdateOptions,
  ) {
    if (busy) throw new Error('Another asset update is in progress')
    const signal = options.signal
      ? AbortSignal.any([lifetime.signal, options.signal])
      : lifetime.signal
    signal.throwIfAborted()
    const draft = { generation: crypto.randomUUID(), revision: state.revision }
    const changes = new Map<string, AssetPackage | null>()
    const seen = new Set<string>()
    const batch: AssetPackage[] = []
    let staged = false
    async function flush() {
      if (!batch.length) return
      staged = true
      await stage(db, draft, batch, signal)
      batch.length = 0
    }
    function reserve(token: string) {
      if (seen.has(token)) throw new Error('Duplicate asset source: ' + token)
      seen.add(token)
    }
    async function prepare() {
      for (const token of options.remove ?? []) {
        reserve(token)
        if (state.pointers.has(token)) changes.set(token, null)
      }
      for await (const source of sources) {
        signal.throwIfAborted()
        const { token, version, size } = source
        const origin = { token, version, size }
        reserve(token)
        const old = index.get(token)
        if (old?.version === version) {
          assertOrigin(origin, old)
          if (skipUnchanged) continue
        }
        const descriptor = await describe(source, signal)
        signal.throwIfAborted()
        assertOrigin(origin, descriptor)
        const entry = snapshot(descriptor)
        if (old?.version === entry.version && old.digest && old.digest !== entry.digest)
          throw new Error('Content changed without a new source version')
        changes.set(entry.token, entry)
        batch.push(entry)
        if (batch.length === batchSize) await flush()
      }
      await flush()
    }
    busy = true
    try {
      await waitForInput(prepare(), signal)
      state.revision = await publish(db, draft, state.pointers, changes, signal)
    } catch (error) {
      if (staged) {
        try {
          await discard(db, draft)
        } catch (cleanup) {
          throw new AggregateError([error, cleanup], 'Asset import and staging cleanup failed')
        }
      }
      throw error
    } finally {
      busy = false
      if (lifetime.signal.aborted) db.close()
    }
    // Never sample cancellation after IDB has confirmed a commit. Apply the same
    // complete batch synchronously before another in-memory query can run.
    const affected = new Set(changes.keys())
    for (const token of changes.keys()) {
      for (const dependent of index.dependents(token)) affected.add(dependent)
    }
    for (const [token, source] of changes) {
      if (source) {
        state.pointers.set(token, draft.generation)
        index.upsert(source)
      } else {
        state.pointers.delete(token)
        index.remove(token)
      }
    }
    for (const token of changes.keys()) {
      for (const dependent of index.dependents(token)) affected.add(dependent)
    }
    return { revision: state.revision, changed: [...changes.keys()], affected: [...affected] }
  }

  return {
    get revision() {
      return state.revision
    },
    get: (token: string) => index.get(token),
    dependents: (token: string) => index.dependents(token),
    resolve,
    inspect,
    /** A partial enumeration cannot remove files. Report removals explicitly. */
    scan(files: Sources<ByteSource>, describe: Describe<ByteSource>, options: UpdateOptions = {}) {
      return update(files, describe, true, options)
    },
    /** Import validated directory records or enrich a prior scan with content digests. */
    importPackages(sources: Sources<AssetPackage>, options: UpdateOptions = {}) {
      return update(sources, (source) => source, false, options)
    },
    close,
  }
}

export type AssetLibrary = Awaited<ReturnType<typeof openAssetLibrary>>
