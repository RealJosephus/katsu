import { SaxesParser } from 'saxes'
import { assertOrigin, type ByteSource } from '../io/source'
import { snapshot, type AssetEntry, type AssetPackage, type AssetRef } from './records'
import type { ZipDirectory } from './zip'
import { readZipEntry } from './zipContent'

export interface ShaderRegistration {
  readonly registry: 'MaterialEditor' | 'KK_MaterialEditor'
  readonly name: string
  readonly asset: string
  readonly assetBundle: string
  readonly ordinals: readonly number[]
  readonly issue?: string
}

/** Preserve symbolic categories and strip rules without turning them into implicit aliases. */
export interface ManifestMigration {
  readonly migrationType: string
  readonly guidOld: string
  readonly guidNew: string
  readonly category: string
  readonly idOld: string
  readonly idNew: string
  readonly optional?: string
  readonly categoryNew?: string
}

export interface ZipManifest {
  readonly ordinal: number
  readonly schemaVersion: 1
  readonly guid: string
  readonly name: string
  readonly version: string
  readonly author: string
  readonly gameLabels: readonly string[]
  readonly games: readonly string[]
  readonly dependencies: readonly string[]
  readonly shaders: readonly ShaderRegistration[]
  readonly migrations: readonly ManifestMigration[]
  readonly package: AssetPackage
}

const manifestName = 'manifest.xml'
const scalar = new Set(['guid', 'name', 'author', 'version', 'game'])

function parse(bytes: Uint8Array) {
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const parser = new SaxesParser({ xmlns: false })
  const stack: string[] = []
  const fields = new Map<string, string>()
  const gameLabels: string[] = []
  const dependencies: AssetRef[] = []
  const registrations: Omit<ShaderRegistration, 'ordinals'>[] = []
  const rules: ManifestMigration[] = []
  let elements = 0
  let attributes = 0
  let capture: { name: string; text: string; guid?: string; version?: string } | undefined
  parser.on('doctype', () => {
    throw new Error('Document types are not supported in ZIPMOD manifests')
  })
  parser.on('xmldecl', ({ encoding }) => {
    if (encoding && encoding.toUpperCase() !== 'UTF-8')
      throw new Error('Expected UTF-8 ZIPMOD manifest')
  })
  parser.on('opentagstart', () => {
    if (++elements > 400_000 || stack.length >= 64)
      throw new RangeError('ZIPMOD XML element limit exceeded')
  })
  parser.on('attribute', () => {
    if (++attributes > 1_000_000) throw new RangeError('ZIPMOD XML attribute limit exceeded')
  })
  parser.on('opentag', ({ name, attributes: a }) => {
    const parent = stack.at(-1)
    if (capture) throw new Error('Unexpected XML inside ZIPMOD field ' + capture.name)
    if (!stack.length) {
      if (name !== 'manifest' || a.xmlns) throw new Error('Expected ZIPMOD manifest root')
      if (a['schema-ver'] !== '1') throw new Error('Unsupported ZIPMOD manifest schema')
    } else if (stack.length === 1 && scalar.has(name)) {
      capture = { name, text: '' }
    } else if (
      name === 'dependency' &&
      (stack.length === 1 || (stack.length === 2 && parent === 'dependencies'))
    ) {
      // Optional declarations only. Sideloader migration sources are not dependencies.
      capture = { name, text: '', guid: a.guid?.trim() ?? '', version: a.version?.trim() ?? '' }
    } else if (
      stack.length === 2 &&
      (parent === 'MaterialEditor' || parent === 'KK_MaterialEditor') &&
      name === 'Shader'
    ) {
      registrations.push({
        registry: parent,
        name: a.Name?.trim() ?? '',
        asset: a.Asset?.trim() ?? '',
        assetBundle: a.AssetBundle?.trim() ?? '',
      })
    } else if (stack.length === 2 && parent === 'migrationInfo' && name === 'info') {
      rules.push({
        migrationType: a.migrationType?.trim() || 'Migrate',
        guidOld: a.guidOld?.trim() ?? '',
        guidNew: a.guidNew?.trim() ?? '',
        category: a.category?.trim() ?? '',
        idOld: a.idOld?.trim() ?? '',
        idNew: a.idNew?.trim() ?? '',
        ...(a.optional !== undefined && { optional: a.optional.trim() }),
        ...(a.categoryNew !== undefined && { categoryNew: a.categoryNew.trim() }),
      })
    }
    stack.push(name)
  })
  function append(text: string) {
    if (capture) capture.text += text
  }
  parser.on('text', append)
  parser.on('cdata', append)
  parser.on('closetag', () => {
    const name = stack.pop()!
    if (!capture) return
    const value = capture.text.trim()
    if (name === 'game') gameLabels.push(capture.text)
    else if (name === 'dependency') {
      const guid = capture.guid || value
      if (!guid || (value && guid !== value))
        throw new Error('Missing or ambiguous ZIPMOD dependency GUID')
      dependencies.push({
        kind: 'manifest',
        name: manifestName,
        guid,
        ...(capture.version && { manifestVersion: capture.version }),
      })
    } else {
      if (fields.has(name)) throw new Error('Duplicate ZIPMOD field: ' + name)
      fields.set(name, value)
    }
    capture = undefined
  })
  parser.write(xml).close()
  const guid = fields.get('guid')
  if (guid === undefined) throw new Error('Missing ZIPMOD GUID field')
  const migrations = rules.map((rule) => ({ ...rule, guidNew: rule.guidNew || guid }))
  return { guid, fields, gameLabels, dependencies, registrations, migrations }
}

/** Read only the root manifest. Never expand a referenced Unity bundle to discover its name. */
export async function readManifest(
  source: ByteSource,
  directory: ZipDirectory,
  signal?: AbortSignal,
): Promise<ZipManifest | undefined> {
  signal?.throwIfAborted()
  assertOrigin(source, directory.directory)
  const roots = directory.entries.flatMap((entry, i) =>
    entry.name.toLowerCase() === manifestName ? [i] : [],
  )
  if (!roots.length) return undefined
  if (roots.length > 1) throw new Error('Ambiguous root ZIPMOD manifest')
  const ordinal = roots[0]!
  const entry = directory.entries[ordinal]!
  if (entry.size > 8 * 1024 * 1024)
    throw new RangeError('ZIPMOD manifest exceeds the 8 MiB XML budget')
  const bytes = await readZipEntry(source, entry, signal)
  signal?.throwIfAborted()
  const { guid, fields, gameLabels, dependencies, registrations, migrations } = parse(bytes)
  const entries: AssetEntry[] = [
    { kind: 'manifest', path: entry.name, name: manifestName, dependencies },
  ]
  const bundles = new Map<string, number[]>()
  if (registrations.length)
    directory.entries.forEach((member, i) => {
      if (member.directory) return
      const path = member.name.replaceAll('\\', '/')
      const list = bundles.get(path)
      if (list) list.push(i)
      else bundles.set(path, [i])
    })
  const shaders = registrations.map((shader): ShaderRegistration => {
    const bundle = shader.assetBundle.replaceAll('\\', '/')
    const path = bundle.startsWith('abdata/') ? bundle : 'abdata/' + bundle
    const ordinals = bundles.get(path) ?? []
    const target = ordinals.length === 1 ? directory.entries[ordinals[0]!] : undefined
    let issue = target?.issue
    if (!shader.name || !bundle) issue = 'Incomplete shader declaration'
    else if (!ordinals.length) issue = 'Missing shader bundle'
    else if (ordinals.length > 1) issue = 'Ambiguous shader bundle'
    if (!issue) entries.push({ kind: 'shader', name: shader.name, path })
    return { ...shader, ordinals, ...(issue && { issue }) }
  })
  const version = fields.get('version')
  const descriptor = snapshot({
    title: fields.get('name') ?? '',
    author: fields.get('author') ?? '',
    token: source.token,
    version: source.version,
    size: source.size,
    directoryOffset: directory.directory.offset,
    guid,
    gameLabels,
    ...(version !== undefined && { manifestVersion: version }),
    entries,
  })
  return {
    ordinal,
    schemaVersion: 1,
    guid,
    name: fields.get('name') ?? '',
    version: version ?? '',
    author: fields.get('author') ?? '',
    gameLabels,
    games: gameLabels.map((s) => s.trim()).filter(Boolean),
    dependencies: dependencies.map((ref) => ref.guid!),
    shaders,
    migrations,
    package: descriptor,
  }
}
