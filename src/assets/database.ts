import type { AssetPackage } from './records'

// Keep the schema version independent of the content revision of one library.
const schema = 1
const stores = ['metadata', 'active', 'packages']

interface Head {
  revision: number
  count: number
  pending: string[]
}

interface Pointer {
  token: string
  generation: string
}

export interface Draft {
  readonly generation: string
  readonly revision: number
}

interface Transaction {
  head: Head
  metadata: IDBObjectStore
  active: IDBObjectStore
  packages: IDBObjectStore
  read<T>(request: IDBRequest<T>, accept: (result: T) => void): void
}

export function connect(name: string, signal?: AbortSignal): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const request = indexedDB.open('katsu.assets.' + name, schema)
    let abandoned = false
    const cancel = (reason: unknown) => {
      abandoned = true
      signal?.removeEventListener('abort', stop)
      reject(reason)
    }
    const stop = () => cancel(signal?.reason)
    signal?.addEventListener('abort', stop, { once: true })
    request.onerror = () => cancel(request.error)
    request.onblocked = () => cancel(new Error('Close other copies of this library to upgrade it'))
    request.onupgradeneeded = () => {
      if (abandoned) {
        request.transaction?.abort()
        return
      }
      const db = request.result
      const metadata = db.createObjectStore('metadata')
      metadata.add({ revision: 0, count: 0, pending: [] } satisfies Head, 'head')
      db.createObjectStore('active', { keyPath: 'token' })
      db.createObjectStore('packages')
    }
    request.onsuccess = () => {
      signal?.removeEventListener('abort', stop)
      if (abandoned) request.result.close()
      else resolve(request.result)
    }
  })
}

/** Issue follow-up requests inside IDB callbacks, while their transaction is active. */
function transact<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  signal: AbortSignal | undefined,
  perform: (tx: Transaction) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const tx = db.transaction(stores, mode)
    const metadata = tx.objectStore('metadata')
    const active = tx.objectStore('active')
    const packages = tx.objectStore('packages')
    let result: T
    let failure: unknown
    function cancel(reason: unknown) {
      try {
        tx.abort()
        failure = reason
      } catch {
        // A commit may already be irreversible. Only the transaction event can decide.
      }
    }
    const stop = () => cancel(signal?.reason)
    signal?.addEventListener('abort', stop, { once: true })
    tx.onabort = () => {
      signal?.removeEventListener('abort', stop)
      reject(failure ?? tx.error ?? new Error('Asset transaction aborted'))
    }
    tx.oncomplete = () => {
      signal?.removeEventListener('abort', stop)
      resolve(result)
    }
    function read<R>(request: IDBRequest<R>, accept: (value: R) => void) {
      request.onsuccess = () => {
        try {
          accept(request.result)
        } catch (error) {
          cancel(error)
        }
      }
    }
    read(metadata.get('head'), (head: Head) => {
      if (
        !Number.isSafeInteger(head?.revision) ||
        head.revision < 0 ||
        !Number.isSafeInteger(head.count) ||
        head.count < 0 ||
        !Array.isArray(head.pending) ||
        head.pending.some((id) => typeof id !== 'string')
      )
        throw new Error('Invalid asset library header')
      result = perform({ head, metadata, active, packages, read })
    })
  })
}

/** Pin the active pointers and their metadata to a single read snapshot. */
export function restore(
  db: IDBDatabase,
  concurrency: number,
  accept: (source: AssetPackage) => void,
  signal?: AbortSignal,
) {
  return transact(db, 'readonly', signal, ({ head, active, packages, read }) => {
    const pointers = new Map<string, string>()
    read(active.getAll(), (rows: Pointer[]) => {
      if (rows.length !== head.count) throw new Error('Incomplete asset directory')
      function next() {
        const row = rows.pop()
        if (!row) return
        const { generation, token } = row
        read(packages.get([generation, token]), (source: AssetPackage) => {
          if (source?.token !== token) throw new Error('Missing asset metadata for ' + token)
          accept(source)
          pointers.set(token, generation)
          next()
        })
      }
      for (let i = Math.min(rows.length, concurrency); i > 0; i--) next()
    })
    return { pointers, revision: head.revision }
  })
}

function check(head: Head, draft: Draft) {
  if (head.revision !== draft.revision)
    throw new Error('Asset library changed. Reopen it before updating.')
}

/** Reclaim interrupted drafts as well as active rows. Invalidate in-flight writers. */
export async function clearMetadata(name: string, signal: AbortSignal) {
  const db = await connect(name, signal)
  try {
    return await transact(db, 'readwrite', signal, ({ head, active, packages, metadata }) => {
      if (head.revision === Number.MAX_SAFE_INTEGER) throw new RangeError('Asset revision overflow')
      const revision = head.revision + 1
      active.clear()
      packages.clear()
      metadata.put({ revision, count: 0, pending: [] } satisfies Head, 'head')
      return { revision, changed: head.count }
    })
  } finally {
    db.close()
  }
}

// Every package key is [generation, token]. Strings sort before arrays in IndexedDB.
function prefix(generation: string) {
  return IDBKeyRange.bound([generation], [generation, []], true, true)
}

export function stage(
  db: IDBDatabase,
  draft: Draft,
  batch: readonly AssetPackage[],
  signal: AbortSignal,
) {
  return transact(db, 'readwrite', signal, ({ head, metadata, packages }) => {
    check(head, draft)
    if (!head.pending.includes(draft.generation)) {
      head.pending.push(draft.generation)
      metadata.put(head, 'head')
    }
    for (const source of batch) packages.add(source, [draft.generation, source.token])
  })
}

export function discard(db: IDBDatabase, draft: Draft) {
  return transact(db, 'readwrite', undefined, ({ head, metadata, packages }) => {
    if (head.revision !== draft.revision || !head.pending.includes(draft.generation)) return
    head.pending = head.pending.filter((id) => id !== draft.generation)
    metadata.put(head, 'head')
    packages.delete(prefix(draft.generation))
  })
}

/** Only this transaction can make staged metadata visible or retire a live record. */
export function publish(
  db: IDBDatabase,
  draft: Draft,
  previous: ReadonlyMap<string, string>,
  changes: ReadonlyMap<string, AssetPackage | null>,
  signal: AbortSignal,
) {
  return transact(
    db,
    changes.size ? 'readwrite' : 'readonly',
    signal,
    ({ head, metadata, active, packages, read }) => {
      check(head, draft)
      if (!changes.size) return head.revision
      if (head.revision === Number.MAX_SAFE_INTEGER) throw new RangeError('Asset revision overflow')
      let stagedCount = 0
      for (const [token, source] of changes) {
        const old = previous.get(token)
        if (old !== undefined) packages.delete([old, token])
        if (source) {
          stagedCount++
          if (!old) head.count++
          active.put({ token, generation: draft.generation } satisfies Pointer)
        } else {
          head.count--
          active.delete(token)
        }
      }
      if (stagedCount) {
        read(packages.count(prefix(draft.generation)), (count) => {
          if (count !== stagedCount) throw new Error('Incomplete staged asset metadata')
        })
      }
      // All other drafts started from the superseded revision. This also reclaims
      // batches abandoned by a process that exited without closing its library.
      for (const id of head.pending) {
        if (id !== draft.generation) packages.delete(prefix(id))
      }
      head.pending = []
      head.revision++
      metadata.put(head, 'head')
      return head.revision
    },
  )
}
