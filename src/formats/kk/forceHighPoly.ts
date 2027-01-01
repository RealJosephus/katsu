/** Force High Poly 1.2.2 enables the asset loader patch by default. */
export function readForceHighPoly(config: string) {
  let active = false
  let enabled: boolean | undefined
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('[')) active = line === '[Config]'
    if (!active || line.startsWith('#')) continue
    const at = line.indexOf('=')
    if (at < 0 || line.slice(0, at).trim() !== 'High poly mode') continue
    if (enabled !== undefined) throw new Error('Duplicate Force High Poly setting')
    const value = line
      .slice(at + 1)
      .trim()
      .toLowerCase()
    if (value !== 'true' && value !== 'false') throw new Error('Invalid Force High Poly setting')
    enabled = value === 'true'
  }
  return enabled ?? true
}
