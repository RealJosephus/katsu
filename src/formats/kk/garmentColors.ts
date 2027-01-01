import { PackedReader } from './pack'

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

export function garmentGroup(coordinate: number, part: number, group: number) {
  return `coordinate.${coordinate}.clothes.${part}.colorInfo.${group}`
}

function isMap(reader: PackedReader) {
  const tag = reader.peekTag()
  return (tag >= 0x80 && tag <= 0x8f) || tag === 0xde || tag === 0xdf
}

function readDye(reader: PackedReader, coordinate: number, part: number, group: number) {
  if (!isMap(reader)) {
    reader.skip()
    return []
  }
  const values = new Map<Component, Field[]>()
  const id = garmentGroup(coordinate, part, group)
  const label = `Outfit ${coordinate + 1} part ${part + 1} dye ${group + 1}`
  reader.map((key) => {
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

function clothes(bytes: Uint8Array, offset: number, coordinate: number) {
  // The BinaryWriter record length is little endian. MessagePack numbers
  // inside it are big endian. Never search the following accessory or makeup data.
  if (bytes.length < 4) return []
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getInt32(0, true)
  if (size <= 0 || size > bytes.length - 4) return []
  const reader = new PackedReader(bytes.subarray(4, 4 + size), offset + 4)
  if (!isMap(reader)) return []
  const fields: Field[] = []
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
          fields.push(...readDye(reader, coordinate, part, group))
      })
    }
  })
  reader.finish()
  return version === '0.0.1' && fields.length === 9 * 4 * 10 ? fields : []
}

/** Expose only complete, fixed-width KK clothing controls. Pattern IDs,
 * slot identities and extensions remain part of the unmodified source. */
export function garmentColorFields(bytes: Uint8Array, offset: number) {
  if (bytes[0] !== 0x97) return []
  const reader = new PackedReader(bytes, offset)
  const count = reader.array()
  const fields: Field[] = []
  for (let coordinate = 0; coordinate < count; coordinate++) {
    const tag = reader.peekTag()
    if (tag < 0xc4 || tag > 0xc6) return []
    const payload = reader.binary()
    const part = clothes(payload, reader.offset - payload.length, coordinate)
    if (!part.length) return []
    fields.push(...part)
  }
  reader.finish()
  return fields
}
