import { blobSource, type ByteSource, type Span } from '../io/source'
import { openAssetLibrary } from './library'
import { clearMetadata } from './database'
import { readManifest } from './manifest'
import { readZipDirectory } from './zip'

export interface PackageInput {
  readonly path: string
  readonly file: File
}

const database = 'package-search-v1'

// The directory fingerprint covers labels, offsets, sizes and checksums, including
// files whose timestamp did not change. It never stands in for a full asset digest.
async function directoryRevision(
  source: ByteSource,
  range: Span,
  modified: number,
  signal: AbortSignal,
) {
  const step = 1024 * 1024
  const hashes = new Uint8Array(Math.ceil(range.length / step) * 32)
  for (let offset = 0; offset < range.length; offset += step) {
    const block = await source.read(
      range.offset + offset,
      Math.min(step, range.length - offset),
      signal,
    )
    const hash = await crypto.subtle.digest('SHA-256', block)
    hashes.set(new Uint8Array(hash), (offset / step) * 32)
  }
  signal.throwIfAborted()
  const fingerprint = new Uint8Array(await crypto.subtle.digest('SHA-256', hashes))
  const hex = Array.from(fingerprint, (b) => b.toString(16).padStart(2, '0')).join('')
  return ['directory-v1', source.size, modified, range.offset, range.length, hex].join('/')
}

async function prepare(input: PackageInput, signal: AbortSignal) {
  const { path, file } = input
  const source = blobSource(file, path)
  const directory = await readZipDirectory(source, signal)
  // Keep the persistent index version separate from the live File's read capability.
  const version = await directoryRevision(source, directory.directory, file.lastModified, signal)
  return { token: path, size: file.size, version, source, directory, modified: file.lastModified }
}

function describeError(token: string, error: unknown) {
  return new Error(token + ' · ' + (error instanceof Error ? error.message : String(error)), {
    cause: error,
  })
}

export async function scanPackages(
  files: readonly PackageInput[],
  signal: AbortSignal,
  progress: (done: number) => void,
) {
  if (!files.length) throw new Error('Select a folder containing ZIPMOD packages.')
  const library = await openAssetLibrary(database, { signal })
  try {
    async function* directories() {
      for (const [index, input] of files.entries()) {
        signal.throwIfAborted()
        try {
          yield await prepare(input, signal)
        } catch (error) {
          signal.throwIfAborted()
          throw describeError(input.path, error)
        }
        if (index % 8 === 7 || index + 1 === files.length) progress(index + 1)
      }
    }
    const result = await library.scan(
      directories(),
      async ({ source, directory, modified, version }, signal) => {
        try {
          const data = await readManifest(source, directory, signal)
          if (!data) throw new Error('Missing root manifest.xml')
          return { ...data.package, modified, version }
        } catch (error) {
          signal.throwIfAborted()
          throw describeError(source.token, error)
        }
      },
      { signal },
    )
    // Never use retained metadata to manufacture a missing file handle.
    const rows = files.map(({ path }) => {
      const s = library.get(path)!
      return {
        path,
        title: s.title ?? '',
        author: s.author ?? '',
        guid: s.guid ?? '',
        version: s.manifestVersion ?? '',
        games: s.gameLabels ?? [],
        shaders: s.entries.filter((e) => e.kind === 'shader').map((e) => e.name),
      }
    })
    return { revision: result.revision, changed: result.changed.length, rows }
  } finally {
    library.close()
  }
}

/** Only an explicit user action can remove unselected catalog rows. */
export async function clearPackageSearch(signal: AbortSignal) {
  return { ...(await clearMetadata(database, signal)), rows: [] }
}

export type PackageReport = Awaited<ReturnType<typeof scanPackages>>
