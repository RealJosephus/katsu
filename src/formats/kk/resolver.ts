import { span, type ByteSource, type Span } from '../../io/source'
import { PackedReader } from './pack'
import { indexPlugins } from './plugins'

export const resolverPlugin = 'com.bepis.sideloader.universalautoresolver'

export interface CharacterReference {
  readonly range: Span
  readonly property: string
  readonly guid: string
  /** Absent on older references. Never substitute category zero. */
  readonly category?: number
  readonly slot: number
  /** A load-specific value, not a package key. */
  readonly localSlot: number
  readonly author?: string | null
  readonly website?: string | null
  readonly name?: string | null
}

export interface CharacterExtension {
  readonly owner: 'block' | 'tail' | 'outfit'
  readonly version: number | null
  readonly range: Span
}

export interface CharacterResolver extends CharacterExtension {
  readonly plugin?: Span
  readonly references: readonly CharacterReference[]
}

function readReference(bytes: Uint8Array, range: Span): CharacterReference {
  const reader = new PackedReader(bytes, range.offset)
  let property: string | undefined
  let guid: string | undefined
  let slot: number | undefined
  let localSlot: number | undefined
  let category: number | undefined
  const metadata: { author?: string | null; website?: string | null; name?: string | null } = {}
  let fields = 0
  function id() {
    const n = reader.natural()
    if (n > 0x7fffffff) reader.fail('Resolver ID out of range')
    return n
  }
  function text() {
    if (reader.peekTag() === 0xc0) {
      reader.skip()
      return null
    }
    return reader.string()
  }
  reader.map((key) => {
    if (++fields > 128) reader.fail('Too many character reference fields')
    switch (key) {
      case 'Property':
        property = reader.string()
        break
      case 'ModID':
        guid = reader.string()
        break
      case 'CategoryNo':
        category = id()
        break
      case 'Slot':
        slot = id()
        break
      case 'LocalSlot':
        localSlot = id()
        break
      case 'Author':
        metadata.author = text()
        break
      case 'Website':
        metadata.website = text()
        break
      case 'Name':
        metadata.name = text()
        break
      default:
        reader.skip()
    }
  })
  reader.finish()
  if (
    !property?.trim() ||
    property.length > 4096 ||
    guid === undefined ||
    guid.length > 4096 ||
    slot === undefined ||
    localSlot === undefined
  )
    throw new Error('Incomplete character reference at byte ' + range.offset)
  return {
    range,
    property,
    guid,
    ...(category !== undefined && { category }),
    slot,
    localSlot,
    ...metadata,
  }
}

/** Retain duplicate properties in source order. The binding layer must detect
 * ambiguity rather than silently selecting the last matching source. */
export async function readCharacterResolver(
  source: ByteSource,
  extension: CharacterExtension,
  signal?: AbortSignal,
): Promise<CharacterResolver> {
  const { version, range } = extension
  if (version !== null && version !== 2 && version !== 3)
    throw new Error('Unsupported character KKEx version')
  const { match } = await indexPlugins(source, range, resolverPlugin, signal)
  const references: CharacterReference[] = []
  if (!match) return { ...extension, references }
  const plugin = span(source, match.value, match.end - match.value)
  if (plugin.length > 16 * 1024 * 1024) throw new Error('Oversized character resolver')
  const bytes = await source.read(plugin.offset, plugin.length, signal)
  if (bytes.length === 1 && bytes[0] === 0xc0) return { ...extension, plugin, references }
  const reader = new PackedReader(bytes, plugin.offset)
  if (reader.array() !== 2 || reader.natural() !== 0)
    reader.fail('Unsupported character resolver version')
  let fields = 0
  reader.map((key) => {
    if (++fields > 4096) reader.fail('Too many character resolver fields')
    if (key !== 'info') return reader.skip()
    const count = reader.array()
    if (count > 100000) reader.fail('Too many character references')
    for (let i = 0; i < count; i++) {
      const data = reader.binary()
      references.push(readReference(data, span(source, reader.offset - data.length, data.length)))
    }
  })
  reader.finish()
  return { ...extension, plugin, references }
}
