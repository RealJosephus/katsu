import { test, expect } from '@playwright/test'
import { mkdir, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { openRuntime } from './browser'
import type { PackageMessage, PackageRequest } from '../src/web/package.worker'
import type { PackageReport } from '../src/assets/catalog'
import { archive } from '../tests/assets/archive'

function pack(title: string, version: string) {
  const manifest =
    '<manifest schema-ver="1"><guid>samples.' +
    title +
    '</guid><name>' +
    title +
    '</name>' +
    '<author>Artist ' +
    title +
    '</author><version>' +
    version +
    '</version><game>KK</game>' +
    '<MaterialEditor><Shader Name="Warm ' +
    title +
    '" AssetBundle="lights.unity3d" Asset="lamp"/>' +
    '</MaterialEditor></manifest>'
  return archive([
    { name: 'manifest.xml', bytes: Buffer.from(manifest) },
    { name: 'abdata/lights.unity3d', bytes: Buffer.alloc(1) },
  ]).bytes
}

test('indexes a folder, refreshes equal-sized packages and clears only metadata', async ({
  page,
}, testInfo) => {
  const root = testInfo.outputPath('Mods')
  const nested = join(root, 'extra')
  await mkdir(nested, { recursive: true })
  const first = join(nested, 'alpha.zipmod')
  const second = join(root, 'beta.zipmod')
  const clock = new Date('2024-01-10T00:00:00.500Z')
  async function replace(path: string, bytes: Buffer) {
    await writeFile(path, bytes)
    await utimes(path, clock, clock)
    expect((await stat(path)).mtime.getTime()).toBe(clock.getTime())
  }
  await replace(first, pack('Lantern', '1.3'))
  await replace(second, pack('Moon', '2.1'))

  const alpha = 'Mods/extra/alpha.zipmod'
  const beta = 'Mods/beta.zipmod'
  async function packages() {
    // Process the replacement before the corrupt package to test atomic publication.
    const paths = (await readdir(root, { recursive: true }))
      .filter((name) => name.endsWith('.zipmod'))
      .sort()
      .reverse()
    return Promise.all(
      paths.map(async (path) => {
        const source = join(root, path)
        const bytes = await readFile(source)
        return {
          path: 'Mods/' + path.replaceAll('\\', '/'),
          bytes: [...bytes],
          lastModified: (await stat(source)).mtime.getTime(),
        }
      }),
    )
  }
  async function work(operation: 'index' | 'clear' | 'cancel' = 'index') {
    const inputs = operation === 'index' ? await packages() : []
    return page.evaluate(
      async ({ inputs, operation, alpha }) => {
        const { createPackageWorker, run, snapshot } = window.runtime
        const files = inputs.map(({ path, bytes, lastModified }) => ({
          path,
          file: new File([Uint8Array.from(bytes)], path.split('/').at(-1)!, {
            type: 'application/zip',
            lastModified,
          }),
        }))
        const worker = createPackageWorker()
        const progress: number[] = []
        try {
          const report = await new Promise<PackageReport>((resolve, reject) => {
            worker.onerror = (event) => reject(new Error(event.message))
            worker.onmessageerror = () => reject(new Error('Invalid worker message'))
            worker.onmessage = ({ data }: MessageEvent<PackageMessage>) => {
              if (data.kind === 'progress') progress.push(data.done)
              else if (data.kind === 'error') reject(new Error(data.message))
              else resolve(data.report)
            }
            // Order the cancellation before the destructive job, independent of IDB latency.
            if (operation === 'cancel')
              worker.postMessage({ kind: 'stop' } satisfies PackageRequest)
            const request: PackageRequest =
              operation === 'index' ? { kind: 'index', files } : { kind: 'clear' }
            worker.postMessage(request)
          })
          const selected = report.rows.find((row) => row.path === alpha)
          const file = selected && files.find((input) => input.path === selected.path)!.file
          const manifest = file
            ? (
                await run(
                  { kind: 'open', source: snapshot(file), name: file.name },
                  new AbortController().signal,
                )
              ).asset.manifest
            : undefined
          return {
            report,
            progress,
            stamps: files.map((input) => input.file.lastModified),
            guid: manifest?.guid,
            version: manifest?.version,
          }
        } finally {
          worker.terminate()
        }
      },
      { inputs, operation, alpha },
    )
  }
  async function persisted() {
    return page.evaluate(
      async ({ alpha, beta }) => {
        const url = '/assets/library.js'
        const { openAssetLibrary }: typeof import('../src/assets/library') = await import(url)
        const library = await openAssetLibrary('package-search-v1')
        try {
          return {
            revision: library.revision,
            versions: [alpha, beta].map((path) => library.get(path)?.manifestVersion ?? null),
          }
        } finally {
          library.close()
        }
      },
      { alpha, beta },
    )
  }
  async function check(revision: number, changed: number, version: string) {
    const { report, progress, stamps, guid, version: opened } = await work()
    expect(stamps).toEqual([clock.getTime(), clock.getTime()])
    expect(progress).toEqual([2])
    expect(report).toMatchObject({ revision, changed })
    expect(report.rows).toEqual([
      {
        path: alpha,
        title: 'Lantern',
        author: 'Artist Lantern',
        guid: 'samples.Lantern',
        version,
        games: ['KK'],
        shaders: ['Warm Lantern'],
      },
      {
        path: beta,
        title: 'Moon',
        author: 'Artist Moon',
        guid: 'samples.Moon',
        version: '2.1',
        games: ['KK'],
        shaders: ['Warm Moon'],
      },
    ])
    expect(guid).toBe('samples.Lantern')
    expect(opened).toBe(version)
    const matching = (keyword: string) =>
      report.rows
        .filter((row) =>
          [row.title, row.author, row.guid, row.version, ...row.games, ...row.shaders].some(
            (term) => term.toLowerCase().includes(keyword.toLowerCase()),
          ),
        )
        .map((row) => row.path)
    for (const key of ['Lantern', 'ARTIST LANTERN', 'samples.lantern', 'Warm Lantern', version]) {
      expect(matching(key)).toEqual([alpha])
    }
    expect(matching('kk')).toEqual([alpha, beta])
    expect(await persisted()).toEqual({ revision, versions: [version, '2.1'] })
  }
  await openRuntime(page)
  await check(1, 2, '1.3')
  await openRuntime(page)
  await check(1, 0, '1.3')
  const update = pack('Lantern', '1.4')
  expect(update.length).toBe(pack('Lantern', '1.3').length)
  await replace(first, update)
  await replace(second, Buffer.alloc(10))
  await expect(work()).rejects.toThrow('beta.zipmod')
  expect(await persisted()).toEqual({ revision: 1, versions: ['1.3', '2.1'] })
  await replace(second, pack('Moon', '2.1'))
  await check(2, 1, '1.4')
  await expect(work('cancel')).rejects.toThrow('Package indexing cancelled.')
  await check(2, 0, '1.4')
  const cleared = await work('clear')
  expect(cleared.report).toEqual({ revision: 3, changed: 2, rows: [] })
  expect(await persisted()).toEqual({ revision: 3, versions: [null, null] })
  await check(4, 2, '1.4')
  expect(await readFile(first)).toEqual(update)
  expect(await readFile(second)).toEqual(pack('Moon', '2.1'))
})
