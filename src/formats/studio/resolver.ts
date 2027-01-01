import { PackedReader } from '../kk/pack'
import { resolverPlugin } from '../kk/resolver'

export const studioResolverPlugin = resolverPlugin
export const maxStudioResolverBytes = 16 * 1024 * 1024

/** The same array can contain items and lights. Only the scene object identifies its kind. */
export interface StudioReference {
  readonly guid: string
  readonly key: number
  readonly order: number
  readonly slot: number
  readonly localSlot: number
  readonly group: number
  readonly category: number
  readonly resolveItem: boolean
}

function reference(bytes: Uint8Array, offset: number): StudioReference {
  const reader = new PackedReader(bytes, offset)
  const numbers = new Map<string, number>()
  let guid = '',
    resolveItem: boolean | undefined
  let fields = 0
  reader.map((name) => {
    if (++fields > 128) reader.fail('Too many Studio reference fields')
    switch (name) {
      case 'ModID':
        guid = reader.string()
        break
      case 'ResolveItem':
        resolveItem = reader.boolean()
        break
      case 'SceneDicKey':
      case 'SceneObjectOrder':
      case 'Slot':
      case 'LocalSlot':
      case 'Group':
      case 'Category': {
        const n = reader.natural()
        if (n > 2147483647) reader.fail('Studio reference integer out of range')
        numbers.set(name, n)
        break
      }
      default:
        reader.skip()
    }
  })
  reader.finish()
  if (!guid.trim() || guid.length > 4096 || numbers.size !== 6 || resolveItem === undefined)
    throw new Error('Incomplete Studio reference at byte ' + offset)
  return {
    guid,
    key: numbers.get('SceneDicKey')!,
    order: numbers.get('SceneObjectOrder')!,
    slot: numbers.get('Slot')!,
    localSlot: numbers.get('LocalSlot')!,
    group: numbers.get('Group')!,
    category: numbers.get('Category')!,
    resolveItem,
  }
}

/** Retain the original slot, load-specific slot and object order as distinct values. */
export function studioReferences(bytes: Uint8Array, offset = 0) {
  if (bytes.length > maxStudioResolverBytes) throw new Error('Oversized Studio resolver')
  const references = new Map<number, StudioReference>()
  if (bytes.length === 1 && bytes[0] === 0xc0) return references
  const reader = new PackedReader(bytes, offset)
  if (reader.array() !== 2 || reader.natural() !== 0)
    throw new Error('Unsupported Studio resolver version')
  let fields = 0
  reader.map((name) => {
    if (++fields > 4096) reader.fail('Too many Studio resolver fields')
    if (name !== 'itemInfo') return reader.skip()
    const count = reader.array()
    if (count > 100000) reader.fail('Too many Studio references')
    for (let i = 0; i < count; i++) {
      const record = reader.binary()
      const ref = reference(record, reader.offset - record.length)
      if (references.has(ref.key)) throw new Error('Duplicate Studio reference for ' + ref.key)
      references.set(ref.key, ref)
    }
  })
  reader.finish()
  return references
}
