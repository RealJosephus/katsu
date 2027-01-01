import { skinChannels, skinColorKeys, type SkinColorKey } from '../formats/kk/skinColors'
import { makerFields, makerValue } from './maker'
import type { Asset, Workspace } from './workspace'

type Tint = readonly [number, number, number, number]
type Colors = Readonly<Record<SkinColorKey, Tint>>

const f = Math.fround
/** The original color conversion rounds both the offset and the
 * normalized base before exponentiation. This affects RGBA8 ties. */
export function linearSkinChannel(value: number) {
  const x = f(value)
  if (x <= f(0.04045)) return f(x / f(12.92))
  if (x >= 1) return f(x ** f(2.2))
  const base = f(f(x + f(0.055)) / f(1.055))
  return f(base ** f(2.4))
}

/** Read the four Body colors as one set. Only RGB goes through the
 * transfer function. Reuse unchanged tints to avoid redundant GPU passes. */
export function bindSkinColors(asset: Asset) {
  const available = makerFields(asset)
  const fields = skinColorKeys.map((key) =>
    skinChannels.map((channel) => {
      const id = 'body.' + key + '.' + channel
      const field = available.get(id)
      if (!field || typeof field.value !== 'number')
        throw new Error('Missing Maker skin color: ' + id)
      return field
    }),
  )
  let previous: Colors | undefined
  return {
    fields: fields.flat(),
    select(workspace: Workspace): Colors {
      if (workspace.selected?.asset !== asset) throw new Error('Unbound Maker skin colors')
      const next = {} as Record<SkinColorKey, Tint>
      let changed = false
      for (const [index, key] of skinColorKeys.entries()) {
        const group = fields[index]!
        const channel = (i: number) => makerValue(workspace, group[i]!)
        const value: Tint = [
          linearSkinChannel(channel(0)),
          linearSkinChannel(channel(1)),
          linearSkinChannel(channel(2)),
          channel(3),
        ]
        const old = previous?.[key]
        if (old && old.every((v, i) => v === value[i])) next[key] = old
        else {
          if (value.some((v) => !Number.isFinite(Math.fround(v))))
            throw new RangeError('Invalid Maker skin color')
          next[key] = value
          changed = true
        }
      }
      if (changed || !previous) previous = next
      return previous
    },
  }
}
