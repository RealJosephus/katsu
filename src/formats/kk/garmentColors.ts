import { PackedReader } from './pack'
import { isGarmentPattern } from './garmentPatterns'

export const garmentComponents = {
  baseColor: ['r', 'g', 'b', 'a'],
  patternColor: ['r', 'g', 'b', 'a'],
  tiling: ['u', 'v'],
} as const

const labels = { baseColor: 'color', patternColor: 'pattern color', tiling: 'pattern scale' }
type Component = keyof typeof garmentComponents
const keys = Object.keys(garmentComponents) as Component[]

interface Field {
  readonly id: string
  readonly label: string
  readonly value: number
  readonly offset: number
}

export interface GarmentPatternField extends Field {
  readonly encoding: 'garmentPattern'
}

interface Outfit {
  readonly offset: number
  readonly length: number
  readonly header: number
  readonly clothes: number
  readonly patterns: readonly GarmentPatternField[]
}

export interface GarmentControls {
  readonly colors: readonly Field[]
  readonly patterns: readonly GarmentPatternField[]
  readonly outfits: readonly Outfit[]
  readonly patternIssue?: string
}

const opaque: GarmentControls = { colors: [], patterns: [], outfits: [] }

export const clothingNames: readonly string[] = [
  'Top',
  'Bot',
  'Bra',
  'Shorts',
  'Gloves',
  'Pants',
  'Socks',
  'ShoesInner',
  'ShoesOuter',
]

/** A mod's original slot can be numerically identical to a built-in pattern.
 * The property path, even on a legacy or unresolved entry, owns this field. */
export function excludeModPatterns(
  controls: GarmentControls,
  properties: Iterable<string>,
): GarmentControls {
  const owned = new Set<string>()
  for (const property of properties) {
    const match = /^outfit([0-6])\.ChaFileClothes\.Clothes([A-Za-z]+)Pattern([0-3])$/.exec(property)
    if (!match) continue
    const part = clothingNames.indexOf(match[2]!)
    if (part >= 0) owned.add(garmentGroup(Number(match[1]), part, Number(match[3])) + '.pattern')
  }
  if (!owned.size) return controls
  const outfits = controls.outfits.map((o) => ({
    ...o,
    patterns: o.patterns.filter((p) => !owned.has(p.id)),
  }))
  const patterns = outfits.flatMap((o) => o.patterns)
  if (patterns.length === controls.patterns.length) return controls
  return {
    colors: controls.colors,
    outfits,
    patterns,
    patternIssue:
      'Mod-owned pattern slots preserved: ' + (controls.patterns.length - patterns.length),
  }
}

export function garmentGroup(coordinate: number, part: number, group: number) {
  return `coordinate.${coordinate}.clothes.${part}.colorInfo.${group}`
}

function isMap(reader: PackedReader) {
  const tag = reader.peekTag()
  return (tag >= 0x80 && tag <= 0x8f) || tag === 0xde || tag === 0xdf
}

function readDye(
  reader: PackedReader,
  coordinate: number,
  part: number,
  group: number,
  patterns: GarmentPatternField[],
) {
  if (!isMap(reader)) {
    reader.skip()
    return []
  }
  const values = new Map<Component, Field[]>()
  const id = garmentGroup(coordinate, part, group)
  const label = `Outfit ${coordinate + 1} part ${part + 1} dye ${group + 1}`
  reader.map((key) => {
    if (key === 'pattern') {
      const offset = reader.offset
      const tag = reader.peekTag()
      if (tag >= 128 && tag !== 0xcc) return reader.skip()
      const value = reader.natural()
      // Keep unknown slots and noncanonical integer encodings opaque.
      if (isGarmentPattern(value) && (tag < 128 || value >= 128))
        patterns.push({
          id: id + '.pattern',
          label: label + ' pattern',
          value,
          offset,
          encoding: 'garmentPattern',
        })
      return
    }
    if (!Object.hasOwn(garmentComponents, key)) return reader.skip()
    const component = key as Component
    const channels = garmentComponents[component]
    if (reader.peekTag() !== 0x90 + channels.length) return reader.skip()
    reader.array()
    const fields: Field[] = []
    for (const channel of channels) {
      if (reader.peekTag() !== 0xca) {
        reader.skip()
        continue
      }
      const value = reader.float()
      fields.push({
        id: id + '.' + component + '.' + channel,
        label: label + ' ' + labels[component] + ' ' + channel.toUpperCase(),
        value,
        offset: reader.offset - 4,
      })
    }
    if (fields.length === channels.length) values.set(component, fields)
  })
  return values.size === keys.length ? keys.flatMap((key) => values.get(key)!) : []
}

function clothes(bytes: Uint8Array, offset: number, coordinate: number, header: number) {
  // The BinaryWriter record length is little endian. MessagePack numbers
  // inside it are big endian. Never search the following accessory or makeup data.
  if (bytes.length < 4) return
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getInt32(0, true)
  if (size <= 0 || size > bytes.length - 4) return
  const reader = new PackedReader(bytes.subarray(4, 4 + size), offset + 4)
  if (!isMap(reader)) return
  const fields: Field[] = []
  const patterns: GarmentPatternField[] = []
  let version = ''
  reader.map((key) => {
    if (key === 'version') {
      version = reader.string()
      return
    }
    if (key !== 'parts' || reader.peekTag() !== 0x99) return reader.skip()
    reader.array()
    for (let part = 0; part < 9; part++) {
      if (!isMap(reader)) {
        reader.skip()
        continue
      }
      reader.map((name) => {
        if (name !== 'colorInfo' || reader.peekTag() !== 0x94) return reader.skip()
        reader.array()
        for (let group = 0; group < 4; group++)
          fields.push(...readDye(reader, coordinate, part, group, patterns))
      })
    }
  })
  reader.finish()
  if (version !== '0.0.1' || fields.length !== 9 * 4 * 10) return
  return { fields, outfit: { offset, length: bytes.length, header, clothes: size, patterns } }
}

/** Keep the enclosing binary and clothing lengths for changes of pattern ID
 * width. Never reinterpret the other records that follow a clothing section. */
export function garmentControls(bytes: Uint8Array, offset: number): GarmentControls {
  if (bytes[0] !== 0x97) return opaque
  const reader = new PackedReader(bytes, offset)
  const count = reader.array()
  const colors: Field[] = []
  const outfits: Outfit[] = []
  for (let coordinate = 0; coordinate < count; coordinate++) {
    const tag = reader.peekTag()
    if (tag < 0xc4 || tag > 0xc6) return opaque
    const header = reader.offset
    const payload = reader.binary()
    const part = clothes(payload, reader.offset - payload.length, coordinate, header)
    if (!part) return opaque
    colors.push(...part.fields)
    outfits.push(part.outfit)
  }
  reader.finish()
  return { colors, outfits, patterns: outfits.flatMap((outfit) => outfit.patterns) }
}
