import type { PackedReader } from './pack'

const labels = {
  skinMainColor: 'Primary skin',
  skinSubColor: 'Secondary skin',
  sunburnColor: 'Tan',
  nailColor: 'Nails',
} as const
const channels = { r: 'red', g: 'green', b: 'blue', a: 'alpha' } as const
export type SkinColorKey = keyof typeof labels
export const skinColorKeys = Object.keys(labels) as SkinColorKey[]
export const skinChannels = Object.keys(channels) as (keyof typeof channels)[]

interface Component {
  readonly id: string
  readonly label: string
  readonly offset: number
  readonly value: number
}

/** Preserve other encodings and incomplete groups as opaque card data. */
export function skinColorFields() {
  const groups = new Map<string, Component[]>()
  return {
    read(key: string, reader: PackedReader) {
      if (!Object.hasOwn(labels, key) || reader.peekTag() !== 0x94) return false
      const label = labels[key as SkinColorKey]
      const fields: Component[] = []
      reader.array()
      for (const channel of skinChannels) {
        if (reader.peekTag() !== 0xca) {
          reader.skip()
          continue
        }
        const value = reader.float()
        fields.push({
          id: 'body.' + key + '.' + channel,
          label: label + ' ' + channels[channel],
          value,
          offset: reader.offset - 4,
        })
      }
      if (fields.length === skinChannels.length) groups.set(key, fields)
      return true
    },
    finish() {
      return groups.size === skinColorKeys.length
        ? skinColorKeys.flatMap((key) => groups.get(key)!)
        : []
    },
  }
}
