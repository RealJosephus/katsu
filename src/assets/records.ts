import { span, type Origin } from '../io/source'

// Different registries may contain the same name or slot.
const kinds = [
  'manifest',
  'base',
  'sideloader',
  'shader',
  'character',
  'outfit',
  'pose',
  'scene',
  'model',
  'stage',
  'prop',
  'texture',
  'motion',
] as const
export type AssetKind = (typeof kinds)[number]

export interface AssetRef {
  readonly kind: AssetKind
  readonly guid?: string
  readonly category?: number
  readonly slot?: number
  readonly path?: string
  readonly name?: string
  readonly token?: string
  readonly version?: string
  readonly manifestVersion?: string
  readonly digest?: string
}

export interface ControlTarget {
  readonly id: string
  readonly kind: 'work' | 'gaze' | 'bone' | 'root'
  readonly path: string
  readonly channel: string
}

export interface AssetEntry {
  readonly kind: AssetKind
  readonly path: string
  readonly name: string
  readonly category?: number
  readonly slot?: number
  readonly range?: { readonly offset: number; readonly length: number }
  readonly dependencies?: readonly AssetRef[]
  readonly targets?: readonly ControlTarget[]
}

export interface AssetPackage extends Origin {
  readonly title?: string
  readonly author?: string
  readonly modified?: number
  readonly guid?: string
  readonly manifestVersion?: string
  readonly gameLabels?: readonly string[]
  readonly directoryOffset?: number
  /** SHA-256 of the entire source. May arrive after the initial directory scan. */
  readonly digest?: string
  readonly entries: readonly AssetEntry[]
}

export interface Candidate {
  readonly source: AssetPackage
  readonly entry: AssetEntry
}

export interface Migration {
  readonly from: AssetRef
  readonly to: AssetRef
}

// Paths are relative to the selected library. Keep spelling and case, and
// normalize only the folder separator. Legacy absolute paths stay in the document.
function logicalPath(path: string) {
  const normalized = path.replaceAll('\\', '/')
  if (
    /^[A-Za-z]:|\0/.test(normalized) ||
    normalized.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error('Expected a relative asset path: ' + path)
  }
  return normalized
}

function isIndex(value: number) {
  return Number.isSafeInteger(value) && value >= 0
}

function checkIdentity(
  value: Pick<AssetRef, 'token' | 'version' | 'digest' | 'guid' | 'manifestVersion'>,
) {
  // Metadata may arrive from JSON or persistent storage. Validate selector
  // types before replacing the old registration or publishing an IDB batch.
  const fields = [value.token, value.version, value.digest, value.guid, value.manifestVersion]
  if (fields.some((v) => v !== undefined && typeof v !== 'string'))
    throw new Error('Invalid asset identity field')
  if (value.digest !== undefined && !/^[\da-f]{64}$/.test(value.digest))
    throw new Error('Invalid asset SHA-256')
  if (value.token?.trim() === '' || value.version?.trim() === '')
    throw new Error('Empty asset source identity')
}

export function copyRef(ref: AssetRef) {
  if (!kinds.includes(ref.kind)) throw new Error('Unknown asset kind')
  checkIdentity(ref)
  if (ref.path !== undefined) logicalPath(ref.path)
  if (ref.name?.trim() === '') throw new Error('Empty asset name')
  const needsSlot = ref.kind === 'base' || ref.kind === 'sideloader'
  if (needsSlot || ref.category !== undefined || ref.slot !== undefined) {
    if (
      ref.category === undefined ||
      !isIndex(ref.category) ||
      ref.slot === undefined ||
      !isIndex(ref.slot)
    ) {
      throw new Error('Asset category and original slot must be non-negative integers')
    }
  }
  if (ref.slot === undefined && !ref.path && !ref.name && !ref.token && !ref.digest) {
    throw new Error('Missing asset locator')
  }
  return Object.freeze({ ...ref })
}

export function snapshot(source: AssetPackage): AssetPackage {
  checkIdentity(source)
  if (
    [source.title, source.author].some((field) => field !== undefined && typeof field !== 'string')
  )
    throw new Error('Invalid package title or author')
  if (!source.token || !source.version || !isIndex(source.size))
    throw new Error('Invalid asset source')
  if (source.modified !== undefined && !Number.isSafeInteger(source.modified))
    throw new Error('Invalid modification time')
  if (
    source.gameLabels !== undefined &&
    (!Array.isArray(source.gameLabels) ||
      source.gameLabels.some((label) => typeof label !== 'string'))
  )
    throw new Error('Invalid asset game labels')
  if (source.directoryOffset !== undefined) span(source, source.directoryOffset, 0)
  const entries = source.entries.map((entry) => {
    copyRef(entry)
    if (!entry.name || !entry.path) throw new Error('Each asset requires a path and name')
    if (entry.kind === 'sideloader' && source.guid === undefined)
      throw new Error('Missing package GUID field')
    if (entry.kind === 'base' && source.guid !== undefined)
      throw new Error('Base assets cannot use a mod GUID')
    if (entry.range) span(source, entry.range.offset, entry.range.length)
    const addresses = new Set<string>()
    const targets = entry.targets?.map((target) => {
      if (
        typeof target.id !== 'string' ||
        !target.id ||
        typeof target.channel !== 'string' ||
        !target.channel ||
        typeof target.path !== 'string' ||
        !['root', 'work', 'gaze', 'bone'].includes(target.kind) ||
        (target.kind !== 'root' && !target.path)
      ) {
        throw new Error('Incomplete control target')
      }
      const key = JSON.stringify([target.kind, target.id, target.channel])
      if (addresses.has(key)) throw new Error('Duplicate control identity: ' + target.id)
      addresses.add(key)
      return Object.freeze({ ...target })
    })
    return Object.freeze({
      ...entry,
      ...(entry.range && { range: Object.freeze({ ...entry.range }) }),
      ...(entry.dependencies && { dependencies: Object.freeze(entry.dependencies.map(copyRef)) }),
      ...(targets && { targets: Object.freeze(targets) }),
    })
  })
  // A descriptor may extend a ByteSource. Do not retain its handle or read closure.
  const {
    token,
    version,
    size,
    modified,
    guid,
    manifestVersion,
    gameLabels,
    directoryOffset,
    digest,
  } = source
  return Object.freeze({
    token,
    version,
    size,
    ...(source.title !== undefined && { title: source.title }),
    ...(source.author !== undefined && { author: source.author }),
    ...(modified !== undefined && { modified }),
    ...(guid !== undefined && { guid }),
    ...(manifestVersion !== undefined && { manifestVersion }),
    ...(gameLabels && { gameLabels: Object.freeze([...gameLabels]) }),
    ...(directoryOffset !== undefined && { directoryOffset }),
    ...(digest !== undefined && { digest }),
    entries: Object.freeze(entries),
  })
}

export function refKey(ref: AssetRef) {
  return JSON.stringify([
    ref.kind,
    ref.token,
    ref.guid,
    ref.category,
    ref.slot,
    ref.path && logicalPath(ref.path),
    ref.name,
    ref.version,
    ref.manifestVersion,
    ref.digest,
  ])
}

/** Every selector indexes a set. No registry has a last-writer-wins slot. */
export function keys(ref: AssetRef): string[] {
  const ids = []
  if (ref.token) ids.push(['token', ref.token])
  if (ref.guid?.trim()) ids.push(['guid', ref.guid])
  if (ref.slot !== undefined) ids.push(['slot', ref.category, ref.slot])
  if (ref.path) ids.push(['path', logicalPath(ref.path)])
  if (ref.name) ids.push(['name', ref.name])
  if (ref.digest) ids.push(['digest', ref.digest])
  return ids.map((id) => JSON.stringify([ref.kind, ...id]))
}

export function selectors({ source, entry }: Candidate) {
  return keys({
    ...entry,
    token: source.token,
    ...(source.guid !== undefined && { guid: source.guid }),
    ...(source.digest && { digest: source.digest }),
  })
}

export function sameLocator(ref: AssetRef, { source, entry }: Candidate) {
  return (
    ref.kind === entry.kind &&
    (ref.guid === undefined || ref.guid === source.guid) &&
    (ref.category === undefined || ref.category === entry.category) &&
    (ref.slot === undefined || ref.slot === entry.slot) &&
    (ref.path === undefined || logicalPath(ref.path) === logicalPath(entry.path)) &&
    (ref.name === undefined || ref.name === entry.name) &&
    (ref.token === undefined || ref.token === source.token)
  )
}

export function matchesSource(ref: AssetRef, { source }: Candidate) {
  // An unlabelled mod cannot be picked by its numeric slot, even if it is
  // currently the only package in the library.
  if (requiresPin(ref) || source.guid?.trim() === '') {
    if (!ref.token || !ref.digest) return false
  }
  return (
    (ref.manifestVersion === undefined || ref.manifestVersion === source.manifestVersion) &&
    (ref.version === undefined || ref.version === source.version) &&
    (ref.digest === undefined || ref.digest === source.digest)
  )
}

export function requiresPin(ref: AssetRef) {
  return ref.guid?.trim() === '' || (ref.kind === 'sideloader' && ref.guid === undefined)
}
