export interface ExpandMaleMaker {
  readonly height: boolean
  readonly underhair: boolean
  readonly compatibility: boolean
}

/** Expand Male Maker 1.1 uses this spelling in its serialized configuration. */
export function readExpandMaleMaker(config: string): ExpandMaleMaker {
  const values = new Map<string, boolean>()
  let active = false
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('[')) active = line === '[Config]'
    if (!active || !line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals < 0) continue
    const key = line.slice(0, equals).trim()
    if (!['Edit Male Height', 'Edit Male Underhair', 'Compatability Mode'].includes(key)) continue
    const value = line
      .slice(equals + 1)
      .trim()
      .toLowerCase()
    if (values.has(key) || !['true', 'false'].includes(value))
      throw new Error('Invalid Expand Male Maker setting: ' + key)
    values.set(key, value === 'true')
  }
  return {
    height: values.get('Edit Male Height') ?? true,
    underhair: values.get('Edit Male Underhair') ?? true,
    compatibility: values.get('Compatability Mode') ?? true,
  }
}
