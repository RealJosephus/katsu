import type { CharacterReference } from './resolver'

// These are the supported card values. Menu order and captions come from
// the character lists, including when a numeric key occurs out of order.
export const skinDetailIds = {
  face: [0, 1, 2, 3, 4, 5],
  body: [0, 1, 2, 3],
} as const
export type SkinPart = keyof typeof skinDetailIds

const categories = { face: 400, body: 420 }

export function stockSkinDetail(part: SkinPart, references: readonly CharacterReference[]) {
  // Both structures use the same unprefixed resolver property. A legacy
  // record without a usable category cannot disambiguate the two slots.
  return !references.some(({ category, property }) => {
    if (category === categories[part]) return true
    if (category === categories.face || category === categories.body) return false
    return property === 'detailId' || property.endsWith('.detailId')
  })
}
