import { garmentComponents, garmentGroup } from '../formats/kk/garmentColors'
import type { MakerGarmentDye } from '../scene/makerGarmentBase'
import { makerFields, makerValue } from './maker'
import { linearMakerChannel } from './makerColor'
import type { Asset, Workspace } from './workspace'

/** A subpart belongs to the top, which owns all four color groups. */
export interface GarmentSlot {
  readonly part: number
  readonly subpart?: 0 | 1 | 2
}

export function garmentKeys(coordinate: number, { part, subpart }: GarmentSlot) {
  if (
    !Number.isInteger(coordinate) ||
    coordinate < 0 ||
    coordinate >= 7 ||
    !Number.isInteger(part) ||
    part < 0 ||
    part >= 9 ||
    (subpart !== undefined && (part !== 0 || ![0, 1, 2].includes(subpart)))
  )
    throw new RangeError('Invalid Maker garment slot')
  // Only the accessory subpart redirects its first region to the fourth dye.
  return [subpart === 2 ? 3 : 0, 1, 2].map((group) => garmentGroup(coordinate, part, group))
}

export function garmentFieldIds(group: string) {
  return Object.entries(garmentComponents).flatMap(([key, channels]) =>
    channels.map((channel) => group + '.' + key + '.' + channel),
  )
}

type Dye = Pick<MakerGarmentDye, 'color' | 'patternColor' | 'scale'>

/** Resolve each active group only once even if multiple surfaces use it. */
export function bindGarmentColors(asset: Asset, slots: readonly GarmentSlot[]) {
  const available = makerFields(asset)
  const coordinate = asset.coordinateType
  if (coordinate === undefined || !slots.length) throw new Error('Missing Maker garment coordinate')
  const groups = slots.map((slot) => garmentKeys(coordinate, slot))
  const controls = Array.from(new Set(groups.flat()), (key) => {
    const fields = garmentFieldIds(key).map((id) => {
      const field = available.get(id)
      if (!field || typeof field.value !== 'number')
        throw new Error('Missing Maker garment color: ' + id)
      return field
    })
    return { key, fields }
  })
  let current = new Map<string, Dye>()
  return {
    fields: controls.flatMap(({ fields }) => fields),
    groups,
    select(workspace: Workspace): ReadonlyMap<string, Dye> {
      if (workspace.selected?.asset !== asset) throw new Error('Unbound Maker garment colors')
      let next: Map<string, Dye> | undefined
      for (const { key, fields } of controls) {
        const value = (i: number) => makerValue(workspace, fields[i]!)
        const rgba = (i: number) =>
          [
            linearMakerChannel(value(i)),
            linearMakerChannel(value(i + 1)),
            linearMakerChannel(value(i + 2)),
            value(i + 3),
          ] as const
        const color = rgba(0)
        const patternColor = rgba(4)
        const scale = [value(8), value(9)] as const
        const old = current.get(key)
        if (
          old &&
          color.every((v, i) => v === old.color[i]) &&
          patternColor.every((v, i) => v === old.patternColor[i]) &&
          scale.every((v, i) => v === old.scale[i])
        )
          continue
        if (![...color, ...patternColor, ...scale].every((v) => Number.isFinite(Math.fround(v))))
          throw new RangeError('Invalid Maker garment color')
        next ??= new Map(current)
        next.set(key, { color, patternColor, scale })
      }
      if (next) current = next
      return current
    },
  }
}
