export interface PluginRecord {
  readonly guid: string
  readonly name: string
  readonly version: string
  readonly path: string
}

export function libraryPath(value: string) {
  const relative = value.replaceAll('\\', '/')
  if (
    /[:\0]/.test(relative) ||
    relative.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('Invalid KK library path')
  return relative
}

/** A host list is a record of one load, not a discovery mechanism or a
 * statement that a particular plugin is enabled for the current character. */
export function readPluginList(text: string) {
  const source: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (!Array.isArray(source) || source.length > 16384) throw new Error('Invalid KK plugin list')
  const entries = new Map<string, PluginRecord>()
  for (const entry of source) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      throw new Error('Invalid KK plugin record')
    const { GUID: guid, Name: name, Version: version, Path: path } = entry
    for (const item of [guid, name, version, path]) {
      if (typeof item !== 'string' || !item.trim() || item.length > 4096 || item.includes('\0'))
        throw new Error('Invalid KK plugin metadata')
    }
    const normalized = libraryPath(path)
    if (!/^BepInEx\/plugins\/.+\.dll$/i.test(normalized))
      throw new Error('Invalid KK plugin location')
    if (entries.has(guid)) throw new Error('Ambiguous KK plugin ID: ' + guid)
    entries.set(guid, { guid, name, version, path: normalized })
  }
  return entries
}
