export interface SliderLimits {
  readonly minimum: number
  readonly maximum: number
}

/** Read the Slider Unlocker 18.2 section only. Loading a config never enables a plugin. */
export function readSliderLimits(config: string): SliderLimits {
  let section = ''
  const entries = new Map<string, number>()
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('[')) {
      section = line
      continue
    }
    if (section !== '[Slider Limits]') continue
    const equals = line.indexOf('=')
    if (equals < 0) continue
    const key = line.slice(0, equals).trim()
    if (key !== 'Minimum slider value' && key !== 'Maximum slider value') continue
    const value = line.slice(equals + 1).trim()
    if (!/^[+-]?\d+$/.test(value) || entries.has(key))
      throw new Error('Invalid Slider Unlocker setting: ' + key)
    entries.set(key, Number(value))
  }
  const minimum = entries.get('Minimum slider value') ?? -100
  const maximum = entries.get('Maximum slider value') ?? 200
  if (minimum < -500 || minimum > 0 || maximum < 100 || maximum > 500)
    throw new RangeError('Invalid Slider Unlocker range')
  return { minimum: Math.fround(minimum / 100), maximum: Math.fround(maximum / 100) }
}
