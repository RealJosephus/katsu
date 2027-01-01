import { readCardEnvelope, cardResolvers, trailingExtension } from './index'
import { readCharacterResolver } from './resolver'
import { PackedReader } from './pack'
import { pngEnd } from './png'
import { readOutfit } from '../outfit'
import { span, type ByteSource, type Origin } from '../../io/source'

type Read<T> = (reader: PackedReader) => T
type Schema = Record<string, Read<unknown>>
type Values<T extends Schema> = { readonly [K in keyof T]: ReturnType<T[K]> }

// Keep missing fields distinct from explicit zeroes. Older records with the same
// version can predate sleeve options, the second emblem and the no-shake flag.
function record<R extends Schema, O extends Schema = Record<never, never>>(
  required: R,
  optional?: O,
): Read<Values<R> & Partial<Values<O>>> {
  const keys = Object.keys(required)
  const fields: Schema = { ...required, ...optional }
  return (reader) => {
    const values: Record<string, unknown> = {}
    reader.map((key) => {
      if (Object.hasOwn(fields, key)) values[key] = fields[key]!(reader)
      else reader.skip()
    })
    for (const key of keys)
      if (!Object.hasOwn(values, key)) reader.fail('Missing coordinate field ' + key)
    return values as Values<R> & Partial<Values<O>>
  }
}

function array<T>(length: number, read: Read<T>): Read<readonly T[]> {
  return (reader) => {
    if (reader.array() !== length) reader.fail('Expected ' + length + ' elements')
    return Array.from({ length }, () => read(reader))
  }
}

function version<T extends string>(expected: T): Read<T> {
  return (reader) => {
    if (reader.string() !== expected) reader.fail('Unsupported coordinate record version')
    return expected
  }
}

const integer = (reader: PackedReader) => reader.int32()
const flag = (reader: PackedReader) => reader.boolean()
const scalar = (reader: PackedReader) => reader.float()
const vector = array(3, scalar)
const rgba = array(4, scalar)
const pair = array(2, flag)
const dye = record(
  { baseColor: rgba, pattern: integer, patternColor: rgba, tiling: array(2, scalar) },
  { offset: array(2, scalar), rotate: scalar },
)
const garment = record(
  { id: integer, colorInfo: array(4, dye), emblemeId: integer },
  { emblemeId2: integer, hideOpt: pair, sleevesType: integer },
)
const clothes = record({
  version(reader) {
    const value = reader.string()
    if (value !== '0.0.1' && value !== '0.0.2') return reader.fail('Unsupported clothing version')
    return value
  },
  parts: array(9, garment),
  subPartsId: array(3, integer),
  hideBraOpt: pair,
  hideShortsOpt: pair,
})

function movements(reader: PackedReader) {
  // The host serializes its rectangular array as [rows, columns, flat data].
  if (reader.array() !== 3 || reader.natural() !== 2 || reader.natural() !== 3)
    reader.fail('Expected two accessory transforms')
  const rows = array(6, vector)(reader)
  return [rows.slice(0, 3), rows.slice(3)] as const
}

const accessory = record(
  {
    type: integer,
    id: integer,
    parentKey: (reader) => reader.string(),
    addMove: movements,
    color: array(4, rgba),
    hideCategory: integer,
  },
  { noShake: flag },
)
const accessories = record({ version: version('0.0.2'), parts: array(20, accessory) })
const makeup = record({
  version: version('0.0.0'),
  eyeshadowId: integer,
  eyeshadowColor: rgba,
  cheekId: integer,
  cheekColor: rgba,
  lipId: integer,
  lipColor: rgba,
  paintId: array(2, integer),
  paintColor: array(2, rgba),
  paintLayout: array(2, array(4, scalar)),
})

const status = record({
  version: version('0.0.0'),
  coordinateType: (reader) => reader.natural(),
  shoesType(reader) {
    const shoes = reader.natural()
    if (shoes > 1) reader.fail('Invalid shoe selection')
    return shoes
  },
  clothesState(reader) {
    const states = reader.binary()
    if (states.length !== 9 || states.some((s) => s > 3)) reader.fail('Invalid clothing states')
    return Array.from(states)
  },
  showAccessory(reader) {
    // Additional visibility flags do not imply additional base accessory records.
    const length = reader.array()
    if (length < 20) reader.fail('Missing accessory visibility flags')
    return Array.from({ length }, () => reader.boolean())
  },
})

/** Decode only the three length-delimited records. All ranges refer to the
 * immutable input, including records nested inside a character card. */
function coordinate(source: Origin, bytes: Uint8Array, offset: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  let pos = 0
  function section<T>(read: Read<T>) {
    if (pos + 4 > bytes.length)
      throw new Error('Missing coordinate length at byte ' + (offset + pos))
    const length = view.getInt32(pos, true)
    pos += 4
    if (length <= 0 || length > bytes.length - pos)
      throw new Error('Invalid coordinate length at byte ' + (offset + pos - 4))
    const range = span(source, offset + pos, length)
    const reader = new PackedReader(bytes.subarray(pos, pos + length), range.offset)
    const data = read(reader)
    reader.finish()
    pos += length
    return { ...data, range }
  }
  const clothing = section(clothes)
  // Converted cards can keep the original clothing payload under a new marker.
  // Validate the embedded layout even when the version follows the parts.
  for (const part of clothing.parts) {
    for (const group of part.colorInfo) {
      const transformed = clothing.version === '0.0.2'
      if (
        (group.offset !== undefined) !== transformed ||
        (group.rotate !== undefined) !== transformed
      )
        throw new Error('Inconsistent dye transform for clothing version ' + clothing.version)
    }
  }
  const items = section(accessories)
  const enabled = bytes[pos++]
  if (enabled !== 0 && enabled !== 1) throw new Error('Invalid coordinate makeup flag')
  const face = section(makeup)
  if (pos !== bytes.length) throw new Error('Trailing coordinate data at byte ' + (offset + pos))
  return {
    range: span(source, offset, bytes.length),
    clothes: clothing,
    accessory: items,
    enableMakeup: enabled === 1,
    makeup: face,
  }
}

export type Coordinate = ReturnType<typeof coordinate>

/** Locate saved package references independently of resource availability. */
export async function readMakerReferences(
  source: ByteSource,
  format: 'card' | 'outfit',
  signal?: AbortSignal,
) {
  if (format === 'outfit') {
    const { extension } = readOutfit(await source.read(0, source.size, signal))
    if (!extension) return []
    const { offset, length, version } = extension
    const range = span(source, offset, length)
    return [await readCharacterResolver(source, { owner: 'outfit', version, range }, signal)]
  }
  const start = await pngEnd(source, signal)
  const { blocks, data } = await readCardEnvelope(source, start, signal)
  const end = data.offset + data.length
  const trailing = await trailingExtension(source, span(source, end, source.size - end), signal)
  return cardResolvers(source, blocks, trailing, signal)
}

/** Read saved slots on demand. Modded IDs and empty slots are source values,
 * independent of which resources are installed or visible in a running scene. */
export async function readWardrobe(
  source: ByteSource,
  format: 'card' | 'outfit',
  signal?: AbortSignal,
) {
  if (format === 'outfit') {
    const bytes = await source.read(0, source.size, signal)
    const outfit = readOutfit(bytes)
    const { offset, length } = outfit.coordinate
    const saved = coordinate(source, bytes.subarray(offset, offset + length), offset)
    return { format, name: outfit.name, outfits: [saved] as const }
  }
  const start = await pngEnd(source, signal)
  const { edition, blocks } = await readCardEnvelope(source, start, signal)
  if (edition !== 'KK' && edition !== 'KK SP' && edition !== 'KKS')
    throw new Error('Unsupported wardrobe edition')
  const sets = blocks.find((block) => block.name === 'Coordinate')!
  const state = blocks.find((block) => block.name === 'Status')!
  if (
    sets.formatVersion !== '0.0.0' ||
    state.formatVersion !== '0.0.0' ||
    sets.length > 4 * 1024 * 1024 ||
    state.length > 1024 * 1024
  )
    throw new Error('Unsupported wardrobe blocks')
  const reader = new PackedReader(await source.read(sets.offset, sets.length, signal), sets.offset)
  const count = reader.array()
  if (count !== 4 && count !== 7) reader.fail('Unsupported outfit count')
  const outfits = Array.from({ length: count }, () => {
    const bytes = reader.binary()
    return coordinate(source, bytes, reader.offset - bytes.length)
  })
  reader.finish()
  const current = new PackedReader(
    await source.read(state.offset, state.length, signal),
    state.offset,
  )
  const settings = status(current)
  current.finish()
  if (settings.coordinateType >= count) current.fail('Invalid active outfit')
  return { format, edition, outfits, status: settings }
}
