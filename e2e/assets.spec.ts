import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { build } from 'vite'
import type { AssetPackage } from '../src/assets'
import type { ByteSource } from '../src/io/source'

// Bundle only the public module for these tests. The application has no test entry point.
declare const AssetLibraryModule: typeof import('../src/assets/library')
let code: string
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    build: {
      target: 'es2023',
      write: false,
      lib: {
        entry: resolve('src/assets/library.ts'),
        name: 'AssetLibraryModule',
        formats: ['iife'],
      },
    },
  })
  if (!Array.isArray(result)) throw new Error('Missing library build')
  code = result[0]!.output[0].code
})

test.beforeEach(async ({ page }) => {
  await page.route('**/library.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Asset library</title>',
    }),
  )
  await page.goto('/library.html')
  await page.addScriptTag({ content: code })
})

async function restart(page: Page) {
  await page.reload()
  await page.addScriptTag({ content: code })
}

const entries = [
  { kind: 'texture', path: 'maps/red', name: 'red' },
  { kind: 'model', path: 'mesh', name: 'mesh', dependencies: [{ kind: 'texture', name: 'red' }] },
  { kind: 'stage', path: 'set', name: 'set' },
] as const
const sources: AssetPackage[] = entries.map((entry) => ({
  token: entry.name,
  version: '1',
  size: Buffer.byteLength(JSON.stringify([entry])),
  entries: [entry],
}))

test('opens the committed revision and reads only changed sources after a reload', async ({
  page,
}) => {
  const initial = await page.evaluate(async (sources) => {
    const library = await AssetLibraryModule.openAssetLibrary('local', { batchSize: 1 })
    const update = await library.importPackages(sources)
    const resolution = library.resolve({ kind: 'model', name: 'mesh' })
    library.close()
    return { update, revision: resolution.revision }
  }, sources)
  expect(initial.update.changed).toEqual(['red', 'mesh', 'set'])
  expect(initial.revision).toBe(1)
  await restart(page)
  const result = await page.evaluate(async (sources) => {
    const library = await AssetLibraryModule.openAssetLibrary('local', { batchSize: 2 })
    const reads: string[] = []
    const files = sources.map(({ token, version, entries }): ByteSource => {
      const file = new File([JSON.stringify(entries)], token)
      return {
        token,
        version,
        size: file.size,
        async read(offset, length, signal) {
          signal?.throwIfAborted()
          reads.push(token)
          return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer())
        },
      }
    })
    async function describe(file: ByteSource, signal: AbortSignal): Promise<AssetPackage> {
      const bytes = await file.read(0, file.size, signal)
      const entries = JSON.parse(new TextDecoder().decode(bytes))
      return { token: file.token, version: file.version, size: file.size, entries }
    }
    const before = library.inspect([{ owner: 'actor', reference: { kind: 'model', name: 'mesh' } }])
    const unchanged = await library.scan(files, describe)
    const rescan = await library.scan([{ ...files[0]!, version: '2' }], describe)
    const dependents = library.dependents('red')
    const removal = await library.importPackages([], { remove: ['red'] })
    library.close()
    return { before, unchanged, rescan, dependents, removal, reads }
  }, sources)
  expect(result.before.revision).toBe(1)
  expect(result.before.assets.map((a) => a.revision)).toEqual([1, 1])
  expect(result.reads).toEqual(['red'])
  expect(result.unchanged).toEqual({ revision: 1, changed: [], affected: [] })
  expect(result.rescan).toEqual({ revision: 2, changed: ['red'], affected: ['red', 'mesh'] })
  expect(result.dependents).toEqual(['mesh'])
  expect(result.removal).toEqual({ revision: 3, changed: ['red'], affected: ['red', 'mesh'] })
  await restart(page)
  const repaired = await page.evaluate(async (source) => {
    const library = await AssetLibraryModule.openAssetLibrary('local')
    const roots = [{ owner: 'actor', reference: { kind: 'model', name: 'mesh' } }] as const
    const missing = library.inspect(roots).diagnostics
    await library.importPackages([source])
    const after = library.inspect(roots)
    library.close()
    return { missing, after }
  }, sources[0]!)
  expect(repaired.missing).toMatchObject([{ status: 'missing', revision: 3, owners: ['actor'] }])
  expect(repaired.after).toMatchObject({ revision: 4, diagnostics: [] })
})

test('rolls back earlier batches after cancellation, invalid input and a native clone failure', async ({
  page,
}) => {
  const checks = await page.evaluate(async (sources) => {
    const { openAssetLibrary } = AssetLibraryModule
    const library = await openAssetLibrary('failed', { batchSize: 1 })
    await library.importPackages(sources)
    const observations = []
    for (const mode of ['cancel', 'path', 'clone', 'duplicate', 'provider']) {
      const controller = new AbortController()
      let during
      async function* input() {
        yield { ...sources[0]!, version: '2' }
        const observer = await openAssetLibrary('failed')
        during = observer.get('red')?.version
        observer.close()
        if (mode === 'cancel') controller.abort()
        if (mode === 'provider') throw new Error('Source reader failed')
        if (mode === 'duplicate') yield sources[0]!
        const extra = {
          ...sources[1]!.entries[0]!,
          ...(mode === 'path' && { path: '../private' }),
          ...(mode === 'clone' && { callback: () => undefined }),
        }
        yield { ...sources[1]!, version: '2', entries: [extra] }
      }
      let failure = ''
      try {
        await library.importPackages(input(), { signal: controller.signal, remove: ['set'] })
      } catch (error) {
        failure = error instanceof DOMException ? error.name : String(error)
      }
      const reader = await openAssetLibrary('failed')
      observations.push({
        failure,
        during,
        after: reader.get('red')?.version,
        live: library.get('red')?.version,
        retained: reader.get('set')?.version,
        revision: reader.revision,
      })
      reader.close()
    }
    library.close()
    return observations
  }, sources)
  expect(checks.map((row) => row.failure)).toEqual([
    'AbortError',
    expect.stringMatching(/relative asset path/),
    'DataCloneError',
    expect.stringMatching(/Duplicate asset/),
    expect.stringMatching(/Source reader failed/),
  ])
  for (const row of checks) {
    expect(row).toMatchObject({ during: '1', after: '1', live: '1', retained: '1', revision: 1 })
  }
})

test('does not publish an older draft over a concurrent update', async ({ page }) => {
  const result = await page.evaluate(async (sources) => {
    const { openAssetLibrary } = AssetLibraryModule
    const first = await openAssetLibrary('overlap', { batchSize: 1 })
    await first.importPackages(sources)
    const second = await openAssetLibrary('overlap')
    async function* input() {
      yield { ...sources[0]!, version: '2' }
      await second.importPackages([{ ...sources[0]!, version: '3' }])
    }
    const stale = await first.importPackages(input()).then(() => 'accepted', String)
    const retry = await first.importPackages([]).then(() => 'accepted', String)
    const previous = first.get('red')?.version
    first.close()
    second.close()
    const reader = await openAssetLibrary('overlap')
    const current = reader.get('red')?.version
    const revision = reader.revision
    reader.close()
    return { stale, retry, previous, current, revision }
  }, sources)
  expect(result).toEqual({
    stale: expect.stringMatching(/library changed/),
    retry: expect.stringMatching(/library changed/),
    previous: '1',
    current: '3',
    revision: 2,
  })
})

test('a page exit between batches leaves only the previous revision visible', async ({ page }) => {
  await page.evaluate(async (sources) => {
    const library = await AssetLibraryModule.openAssetLibrary('interrupted', { batchSize: 1 })
    await library.importPackages(sources)
    return new Promise<void>((ready, reject) => {
      async function* input() {
        yield { ...sources[0]!, version: '2' }
        ready()
        await new Promise(() => {})
      }
      void library.importPackages(input(), { remove: ['mesh'] }).catch(reject)
    })
  }, sources)
  await restart(page)
  const result = await page.evaluate(async (source) => {
    const library = await AssetLibraryModule.openAssetLibrary('interrupted')
    const previous = [library.get('red')?.version, library.get('mesh')?.version]
    const update = await library.importPackages([{ ...source, version: '3' }])
    library.close()
    // Inspect physical rows after recovery. No abandoned or superseded versions should remain.
    const count = await new Promise<number>((resolve, reject) => {
      const request = indexedDB.open('katsu.assets.interrupted')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const count = db.transaction('packages').objectStore('packages').count()
        count.onsuccess = () => {
          db.close()
          resolve(count.result)
        }
        count.onerror = () => reject(count.error)
      }
    })
    return { previous, update, count }
  }, sources[0]!)
  expect(result).toMatchObject({
    previous: ['1', '1'],
    update: { revision: 2, changed: ['red'] },
    count: 3,
  })
})

test('cancels a stalled directory read and ignores its late value', async ({ page }) => {
  const result = await page.evaluate(async (sources) => {
    const library = await AssetLibraryModule.openAssetLibrary('delayed', { batchSize: 1 })
    await library.importPackages(sources)
    const controller = new AbortController()
    let resume!: () => void
    let finished!: () => void
    const wait = new Promise<void>((resolve) => {
      resume = resolve
    })
    const done = new Promise<void>((resolve) => {
      finished = resolve
    })
    async function* input() {
      try {
        yield { ...sources[0]!, version: '2' }
        controller.abort()
        await wait
        yield { ...sources[1]!, version: '2' }
      } finally {
        finished()
      }
    }
    const status = await library.importPackages(input(), { signal: controller.signal }).then(
      () => 'accepted',
      (error: DOMException) => error.name,
    )
    await library.importPackages([{ ...sources[0]!, version: '3' }])
    resume()
    await done
    library.close()
    const reader = await AssetLibraryModule.openAssetLibrary('delayed')
    const versions = [reader.get('red')?.version, reader.get('mesh')?.version]
    reader.close()
    return { status, versions, revision: reader.revision }
  }, sources)
  expect(result).toEqual({ status: 'AbortError', versions: ['3', '1'], revision: 2 })
})

test('verifies staged records before retiring earlier metadata', async ({ page }) => {
  const result = await page.evaluate(async (sources) => {
    const { openAssetLibrary } = AssetLibraryModule
    const library = await openAssetLibrary('truncated', { batchSize: 1 })
    await library.importPackages(sources)
    async function* input() {
      yield { ...sources[0]!, version: '2' }
      // Remove only a staged record to exercise the final transaction's integrity check.
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('katsu.assets.truncated')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction(['metadata', 'packages'], 'readwrite')
          const head = tx.objectStore('metadata').get('head')
          head.onsuccess = () => {
            tx.objectStore('packages').delete([head.result.pending[0], 'red'])
          }
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
        }
      })
    }
    const error = await library
      .importPackages(input(), { remove: ['mesh'] })
      .then(() => 'accepted', String)
    library.close()
    const reader = await openAssetLibrary('truncated')
    const versions = [reader.get('red')?.version, reader.get('mesh')?.version]
    reader.close()
    return { error, versions, revision: reader.revision }
  }, sources)
  expect(result).toEqual({
    error: expect.stringMatching(/Incomplete staged/),
    versions: ['1', '1'],
    revision: 1,
  })
})
