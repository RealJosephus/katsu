import type { GarmentOptions } from './garmentOptions'
import type { WardrobeActivity, WardrobeLayer } from './wardrobeLayer'
import { wardrobeMasks } from './wardrobeMasks'
import { checkClothingStates, wardrobeStates } from './wardrobeState'

type Layer = WardrobeLayer | null
type Active = WardrobeActivity | null
type Channels = readonly [number, number]
interface MaskState {
  readonly top: Active
  readonly inner: Active
  readonly jacket: Active
  readonly channels: Channels
}

export interface WardrobeStatus {
  readonly clothesState: readonly number[]
  readonly shoesType: number
  readonly showAccessory: readonly boolean[]
  readonly visibleAll?: boolean
  readonly visibleBodyAlways?: boolean
  readonly visibleHeadAlways?: boolean
}

export interface WardrobeFrame {
  readonly body: boolean
  readonly head: boolean
  readonly hair: boolean
  readonly garments: readonly Active[]
  readonly subparts: readonly Active[]
  readonly accessories: readonly Active[]
  readonly channels: Channels
  update(status: WardrobeStatus, clothes: GarmentOptions, forceMask?: boolean): WardrobeFrame
}

const topChannels: readonly Channels[] = [
  [1, 1],
  [0, 1],
  [0, 1],
  [0, 0],
]

function changesMask(layer: Layer, previous: Active, state: number) {
  if (!layer || !previous) return false
  for (const [i, name] of ['n_top_a', 'n_top_b'].entries()) {
    const id = layer.names.get(name)
    if (id !== undefined && previous.nodes.get(id)!.activeSelf !== (state === i)) return true
  }
  return false
}

/** Use the actual mounted objects after registration selection, suppression
 * and skeleton assignment. The initial evaluation refreshes the mask. Reuse
 * its update method for subsequent status changes on the same instances. */
export function wardrobeVisibility(
  garments: readonly Layer[],
  subparts: readonly Layer[] = [null, null, null],
  accessories: readonly Layer[] = [],
) {
  if (garments.length !== 9 || subparts.length !== 3) throw new Error('Invalid wardrobe slot count')
  const top = garments[0]?.garment
  const bottom = garments[1]?.garment
  const kind = top?.kind
  const subCategory = kind === 1 ? 200 : kind === 2 ? 210 : undefined
  if (
    subparts.some(
      (part, i) =>
        part && (subCategory === undefined || part.garment?.category !== subCategory + i),
    )
  )
    throw new Error('Mismatched wardrobe subpart')
  if (accessories.some((part) => part && !part.accessory))
    throw new Error('Expected mounted accessory')
  const notBra =
    kind === 1 || kind === 2
      ? !!subparts[0]?.garment?.notBra || (kind === 2 && !!subparts[1]?.garment?.notBra)
      : !!top?.notBra
  const links = {
    notBot: !!top?.notBot,
    notBra,
    notShorts: !!garments[2]?.garment?.suppressPartner,
    hideShortsBot: !!bottom?.hideShorts,
  }
  const sources = garments.map((layer, i) => {
    if (!layer) return null
    if (layer.garment?.category !== 105 + Math.min(i, 7)) throw new Error('Mismatched garment slot')
    return {
      stateType: layer.garment.stateType,
      pairedLayer: i < 4 && layer.names.has(i % 2 === 0 ? 'n_bot_a' : 'n_top_a'),
    }
  })
  const states = wardrobeStates(sources, links)
  const bottomSkirt = garments[1]?.names.has('db_skirt')
  function evaluate(
    status: WardrobeStatus,
    clothes: GarmentOptions,
    previous?: MaskState,
    refresh = false,
  ): WardrobeFrame {
    const { clothesState: s, shoesType, showAccessory } = status
    checkClothingStates(s)
    if (shoesType !== 0 && shoesType !== 1) throw new Error('Invalid shoe selection')
    if (showAccessory.length < accessories.length)
      throw new Error('Missing accessory visibility flags')
    const body = status.visibleAll !== false && status.visibleBodyAlways !== false
    const head = body && status.visibleHeadAlways !== false
    const hair =
      head && !accessories.some((layer, i) => layer?.accessory?.hideHair && showAccessory[i])
    const skirt = !bottomSkirt || s[1] === 3
    function apply(
      slot: number,
      on: boolean,
      layers: Record<string, boolean> = {},
      control?: boolean,
    ) {
      return (
        garments[slot]?.evaluate(body && on, layers, true, body, { clothes, slot }, control) ?? null
      )
    }
    const shirt = { n_top_a: s[0] === 0, n_top_b: s[0] === 1 }
    const upper = apply(
      0,
      s[0] !== 3,
      {
        ...shirt,
        n_bot_a: s[1] === 0 && s[0] !== 3,
        n_bot_b: s[1] !== 0 && s[0] !== 3,
      },
      skirt,
    )
    const parts = subparts.map(
      (part, i) =>
        part?.evaluate(
          body && s[0] !== 3,
          shirt,
          !!upper?.root.activeInHierarchy,
          body,
          undefined,
          i < 2 ? skirt : undefined,
        ) ?? null,
    )
    const lower = apply(1, !links.notBot && s[1] !== 3, {
      n_bot_a: s[1] === 0,
      n_bot_b: s[1] === 1,
      n_top_a: s[0] === 0 && s[1] !== 2,
      n_top_b: s[0] !== 0 && s[1] !== 2,
    })
    const covered = links.hideShortsBot && lower?.root.activeSelf && s[1] === 0
    const visible = [
      upper,
      lower,
      apply(2, !links.notBra && s[2] !== 3, {
        n_top_a: s[2] === 0,
        n_top_b: s[2] === 1,
        n_bot_a: s[3] === 0 && s[2] !== 3,
        n_bot_b: s[3] !== 0 && s[2] !== 3,
      }),
      apply(3, !covered && !links.notShorts && s[3] !== 3, {
        n_bot_a: s[3] === 0,
        n_bot_b: s[3] === 1,
        n_bot_c: s[3] === 2,
      }),
      apply(4, s[4] === 0),
      apply(5, s[5] === 0 || s[5] === 1, { n_panst_a: s[5] === 0, n_panst_b: s[5] === 1 }),
      apply(6, s[6] === 0),
      apply(7, shoesType === 0 && s[7] === 0),
      apply(8, shoesType === 1 && s[8] === 0),
    ]
    const items = accessories.map(
      (layer, i) =>
        layer?.evaluate(
          body && showAccessory[i]! && (!layer.accessory!.partsOfHead || head),
          {},
          true,
          body,
        ) ?? null,
    )
    // ChangeAlphaMask runs on local layer transitions, even under a
    // hidden root. Moving between two absent layers can leave it untouched.
    const rewrite =
      refresh ||
      !previous ||
      changesMask(garments[0]!, previous.top, s[0]!) ||
      changesMask(subparts[0]!, previous.inner, s[0]!) ||
      (kind === 2 && changesMask(subparts[1]!, previous.jacket, s[0]!))
    const channels = rewrite ? topChannels[s[0]!]! : previous.channels
    const mask = { top: upper, inner: parts[0]!, jacket: parts[1]!, channels }
    return {
      body,
      head,
      hair,
      garments: visible,
      subparts: parts,
      accessories: items,
      channels,
      update: (next, options, forceMask) => evaluate(next, options, mask, forceMask),
    }
  }
  return {
    links,
    states,
    masks: wardrobeMasks(garments, subparts),
    evaluate: (status: WardrobeStatus, clothes: GarmentOptions) => evaluate(status, clothes),
  }
}
