import { assertOrigin } from '../../io/source'
import { clothingNames } from './garmentColors'
import type { CharacterReference, CharacterResolver } from './resolver'
import type { readWardrobe } from './wardrobe'
import { wardrobeCategory } from './wardrobeList'

export type Wardrobe = Awaited<ReturnType<typeof readWardrobe>>

export interface WardrobeField {
  readonly outfit: number
  readonly kind: 'garment' | 'pattern' | 'emblem' | 'subpart' | 'accessory'
  readonly part: number
  readonly layer?: number
  readonly category: number
  readonly saved: number
}

export type WardrobeLink = { readonly reference: CharacterReference } & (
  | { readonly status: 'matched'; readonly field: WardrobeField }
  | { readonly status: 'conflict' | 'extension' | 'unsupported'; readonly message: string }
)

function fields(wardrobe: Wardrobe) {
  const values = new Map<string, WardrobeField>()
  for (const [outfit, { clothes, accessory }] of wardrobe.outfits.entries()) {
    const prefix = wardrobe.format === 'card' ? 'outfit' + outfit + '.' : ''
    const garments = prefix + 'ChaFileClothes.Clothes'
    clothes.parts.forEach((g, part) => {
      const key = garments + clothingNames[part]
      const category = part === 8 ? 112 : 105 + part
      values.set(key, { outfit, part, kind: 'garment', category, saved: g.id })
      g.colorInfo.forEach(({ pattern }, layer) => {
        values.set(key + 'Pattern' + layer, {
          outfit,
          part,
          kind: 'pattern',
          layer,
          category: 430,
          saved: pattern,
        })
      })
      const emblem = { outfit, part, kind: 'emblem' as const, category: 431 }
      values.set(key + 'Emblem', { ...emblem, layer: 0, saved: g.emblemeId })
      if (g.emblemeId2 !== undefined)
        values.set(key + 'Emblem2', { ...emblem, layer: 1, saved: g.emblemeId2 })
    })
    clothes.subPartsId.forEach((saved, part) => {
      const field = { outfit, part, kind: 'subpart' as const, saved }
      const suffix = 'ABC'[part]!
      values.set(garments + 'SailorSub' + suffix, { ...field, category: 200 + part })
      values.set(garments + 'JacketSub' + suffix, { ...field, category: 210 + part })
    })
    accessory.parts.forEach(({ type, id }, part) => {
      values.set(prefix + 'accessory' + part + '.ChaFileAccessory.PartsInfo.id', {
        outfit,
        part,
        kind: 'accessory',
        category: type,
        saved: id,
      })
    })
  }
  return values
}

function address(ref: CharacterReference) {
  // Both top variants serialize their components in the same three slots.
  return ref.property.replace(/Clothes(?:Jacket|Sailor)Sub([ABC])$/, 'ClothesSub$1')
}

/** Link each saved UAR entry to its actual scalar before considering a package.
 * Other character domains remain in the original resolver records. */
export function wardrobeLinks(
  wardrobe: Wardrobe,
  resolvers: readonly CharacterResolver[],
): WardrobeLink[] {
  const source = wardrobe.outfits[0]!.range
  const refs = []
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const resolver of resolvers) {
    assertOrigin(source, resolver.range)
    if ((resolver.owner === 'outfit') !== (wardrobe.format === 'outfit'))
      throw new Error('Mismatched wardrobe resolver owner')
    for (const ref of resolver.references) {
      assertOrigin(source, ref.range)
      if (!/^(?:outfit|accessory|ChaFileClothes\.)/.test(ref.property)) continue
      const key = address(ref)
      if (seen.has(key)) repeated.add(key)
      seen.add(key)
      refs.push(ref)
    }
  }
  if (!refs.length) return []
  const values = fields(wardrobe)
  return refs.map((reference): WardrobeLink => {
    const { property, category, slot, localSlot } = reference
    if (repeated.has(address(reference)))
      return {
        status: 'conflict',
        reference,
        message: 'Multiple references for one wardrobe field',
      }
    const field = values.get(property)
    if (!field) {
      const match =
        /^(?:outfit(?:\d+\.|\.\d+))?accessory(\d+)\.ChaFileAccessory\.PartsInfo\.id$/.exec(property)
      if (match && Number(match[1]) >= 20)
        return { status: 'extension', reference, message: 'Outside the base accessory slots' }
      return { status: 'unsupported', reference, message: 'Unknown wardrobe field' }
    }
    if (
      !wardrobeCategory(field.category) ||
      (category !== undefined && category !== field.category)
    )
      return { status: 'conflict', reference, message: 'Inconsistent wardrobe category' }
    if (field.saved !== slot && field.saved !== localSlot)
      return { status: 'conflict', reference, message: 'Inconsistent wardrobe slot' }
    return { status: 'matched', reference, field }
  })
}
