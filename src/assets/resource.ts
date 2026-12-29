import { assertOrigin, span, type Span } from '../io/source'
import { unityFileOrigin, type UnityDirectory, type UnityFile } from './unity'

export interface StreamingInfo {
  readonly path: string
  readonly offset: bigint
  readonly size: number
  /** Original descriptor in the serialized file, when obtained from an object. */
  readonly range?: Span
}

export interface ResourceLocation {
  readonly ordinal: number
  /** Relative to the selected UnityFS child. Large streams can be read in subspans. */
  readonly range: Span
}

const serialized = 4
const archive = 'archive:/'

function relative(path: string) {
  if (
    /^[A-Za-z][A-Za-z0-9+.-]*:|\0/.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error('UnityFS: invalid relative resource path')
  }
  return path
}

function uniqueFile(directory: UnityDirectory, path: string): UnityFile {
  let match: UnityFile | undefined
  for (const file of directory.files) {
    if (file.path.replaceAll('\\', '/') !== path) continue
    if (match)
      throw new Error(
        'UnityFS: ambiguous file path at records ' + match.ordinal + ' and ' + file.ordinal,
      )
    match = file
  }
  if (!match) throw new Error('UnityFS: resource missing from this directory: ' + path)
  return match
}

/** Resolve only within the supplied bundle. An archive URI names both the owner and the target. */
export function locateResource(
  directory: UnityDirectory,
  ownerOrdinal: number,
  info: StreamingInfo,
): ResourceLocation {
  const owner = unityFileOrigin(directory, ownerOrdinal)
  if (info.range !== undefined) {
    assertOrigin(owner, info.range)
    span(owner, info.range.offset, info.range.length)
  }
  if (info.path === '') throw new Error('UnityFS: empty path has no external resource')
  if (typeof info.path !== 'string' || info.path.length > archive.length + 2 * 65535 + 1)
    throw new Error('UnityFS: invalid resource path')
  if (
    typeof info.offset !== 'bigint' ||
    info.offset < 0n ||
    info.offset > BigInt(Number.MAX_SAFE_INTEGER)
  )
    throw new RangeError('UnityFS: invalid or unsafe resource offset')
  if (!Number.isInteger(info.size) || info.size < 0 || info.size > 0xffffffff)
    throw new RangeError('UnityFS: invalid resource size')

  const file = directory.files[ownerOrdinal]!
  if (!(file.flags & serialized))
    throw new Error('UnityFS: resource owner is not a serialized file')
  const ownerPath = relative(file.path.replaceAll('\\', '/'))
  const path = info.path.replaceAll('\\', '/')
  let target: string
  if (path.startsWith(archive)) {
    const prefix = archive + ownerPath + '/'
    if (!path.startsWith(prefix))
      throw new Error('UnityFS: archive path does not match the serialized owner')
    uniqueFile(directory, ownerPath)
    target = relative(path.slice(prefix.length))
  } else {
    target = ownerPath.slice(0, ownerPath.lastIndexOf('/') + 1) + relative(path)
  }
  const resource = uniqueFile(directory, target)
  if (resource.flags & serialized) throw new Error('UnityFS: resource points to a serialized file')
  const child = unityFileOrigin(directory, resource.ordinal)
  return Object.freeze({
    ordinal: resource.ordinal,
    range: span(child, Number(info.offset), info.size),
  })
}
