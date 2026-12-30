export interface SliderHighlight {
  readonly enabled: boolean
  readonly color: readonly [number, number, number, number]
}

/** SliderHighlight 2.1.1.1 stores an RGBA hex string in Maker Highlights. */
export function readSliderHighlight(config: string): SliderHighlight {
  let active = false
  const settings = new Map<string, string>()
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('[')) active = line === '[Maker Highlights]'
    if (!active || !line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals < 0) continue
    const key = line.slice(0, equals).trim()
    if (key !== 'Color' && key !== 'Slider Highlights') continue
    if (settings.has(key)) throw new Error('Duplicate SliderHighlight setting: ' + key)
    settings.set(key, line.slice(equals + 1).trim())
  }
  const enabled = settings.get('Slider Highlights') ?? 'true'
  const color = settings.get('Color') ?? '00FFFFFF'
  if (!/^(true|false)$/i.test(enabled) || !/^([0-9a-f]{2}){4}$/i.test(color))
    throw new Error('Invalid SliderHighlight config')
  const component = (i: number) => Number.parseInt(color.slice(i, i + 2), 16) / 255
  return {
    enabled: enabled.toLowerCase() === 'true',
    color: [component(0), component(2), component(4), component(6)],
  }
}
