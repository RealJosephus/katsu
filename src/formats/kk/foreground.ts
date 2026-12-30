import { SaxesParser } from 'saxes'
import { smallFileLimit, type ByteSource } from '../../io/source'

export interface ForegroundSettings {
  readonly eyes: boolean
  readonly brows: boolean
}

/** Read the two Etc flags from the selected system.xml. An initialized
 * configuration starts with both flags off, even when a key is absent. */
export async function readForegroundSettings(
  source: ByteSource,
  signal?: AbortSignal,
): Promise<ForegroundSettings> {
  if (source.size > smallFileLimit) throw new RangeError('Oversized Maker configuration')
  const bytes = await source.read(0, source.size, signal)
  const parser = new SaxesParser({ xmlns: false })
  const stack: string[] = []
  const flags = new Map<string, boolean>()
  let text = ''
  let key: string | undefined
  let etc = false
  parser.on('doctype', () => {
    throw new Error('Unsupported Maker configuration document type')
  })
  parser.on('xmldecl', ({ encoding }) => {
    if (encoding && encoding.toUpperCase() !== 'UTF-8')
      throw new Error('Expected UTF-8 Maker configuration')
  })
  parser.on('opentag', ({ name }) => {
    if (key || stack.length >= 32 || (!stack.length && name !== 'System'))
      throw new Error('Invalid Maker configuration structure')
    if (stack.length === 1 && name === 'Etc') {
      if (etc) throw new Error('Duplicate Maker configuration section')
      etc = true
    }
    if (
      stack.length === 2 &&
      stack[1] === 'Etc' &&
      (name === 'ForegroundEyes' || name === 'ForegroundEyebrow')
    ) {
      if (flags.has(name)) throw new Error('Duplicate Maker setting: ' + name)
      key = name
      text = ''
    }
    stack.push(name)
  })
  const append = (value: string) => {
    if (key) text += value
  }
  parser.on('text', append)
  parser.on('cdata', append)
  parser.on('closetag', () => {
    if (key) {
      const value = text.trim().toLowerCase()
      if (value !== 'true' && value !== 'false') throw new Error('Invalid Maker setting: ' + key)
      flags.set(key, value === 'true')
      key = undefined
    }
    stack.pop()
  })
  parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close()
  if (!etc) throw new Error('Missing Maker configuration section')
  return {
    eyes: flags.get('ForegroundEyes') ?? false,
    brows: flags.get('ForegroundEyebrow') ?? false,
  }
}
