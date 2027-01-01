export interface GarmentStateSource {
  readonly stateType: number
  /** The garment has a reference to its partner's first visible layer. */
  readonly pairedLayer: boolean
}

export interface WardrobeLinks {
  readonly notBot: boolean
  readonly notBra: boolean
  readonly notShorts: boolean
}

export type GarmentChange =
  | { kind: 'set'; slot: number; state: number; forward?: boolean }
  | { kind: 'next' | 'previous'; slot: number }
  | { kind: 'all'; state: number }
  | { kind: 'refresh' }

const modes: readonly (readonly number[])[] = [
  [0, 1, 3],
  [0, 3],
  [0, 1, 2, 3],
]

function supported(parts: readonly (GarmentStateSource | null)[], links: WardrobeLinks) {
  if (parts.length !== 9) throw new Error('Expected nine clothing slots')
  const types = parts.map((part) => {
    const type = part?.stateType ?? 3
    if (!Number.isInteger(type) || type < 0 || type > 255)
      throw new Error('Invalid clothing state type')
    return type
  })
  // AddClothesStateKind updates the lower piece first. Its result feeds
  // back into the upper piece, including when a registration is absent.
  let [top, bottom, bra, shorts] = types
  if (bottom !== 0 && parts[0]?.pairedLayer) {
    if (top === 0) bottom = 0
    else if (top === 1 && bottom === 2) bottom = 1
  }
  if (top !== 0 && parts[1]?.pairedLayer) {
    if (bottom === 0) top = 0
    else if (bottom === 1 && top === 2) top = 1
  }
  if (links.notBra) {
    bra = 3
    if (links.notShorts) shorts = 3
  }
  if (shorts !== 0 && shorts !== 2 && parts[2]?.pairedLayer) {
    if (bra === 0) shorts = 0
    else if (bra === 1 && shorts === 3) shorts = 1
  }
  if (bra !== 0 && bra !== 2 && parts[3]?.pairedLayer) {
    if (shorts === 0) bra = 0
    else if (shorts === 1 && bra === 3) bra = 1
  }
  types.splice(0, 4, top!, bottom!, bra!, shorts!)
  return types.map((type) => modes[type] ?? [])
}

export function checkClothingStates(states: readonly number[]) {
  if (states.length !== 9 || states.some((s) => !Number.isInteger(s) || s < 0 || s > 3))
    throw new Error('Invalid clothing states')
}

/** Compute the available controls for a loaded outfit. Commands always
 * start from the supplied status, which may contain unsupported values. */
export function wardrobeStates(
  parts: readonly (GarmentStateSource | null)[],
  links: WardrobeLinks,
) {
  const available = supported(parts, links)
  const { notBot, notShorts } = links
  function change(previous: readonly number[], action: GarmentChange) {
    checkClothingStates(previous)
    const result = previous.slice()
    function write(slot: number, state: number, forward = true) {
      const allowed = available[slot]
      if (!Number.isInteger(slot) || !allowed) throw new Error('Invalid garment slot')
      if (!Number.isInteger(state) || state < 0 || state > 3)
        throw new Error('Invalid clothing state')
      if (allowed.length) {
        while (!allowed.includes(state)) {
          state = (state + (forward ? 1 : 3)) % 4
          if (state === result[slot]) break
        }
      }
      result[slot] = state
      if (slot >= 7) {
        const other = slot === 7 ? 8 : 7
        if (state !== 0 || available[other]!.length) result[other] = state
      } else if (slot < 4 && (slot < 2 ? notBot : notShorts)) {
        const other = slot ^ 1
        if (state === 3 || result[other] === 3) result[other] = state
      }
    }
    switch (action.kind) {
      case 'set':
        write(action.slot, action.state, action.forward)
        break
      case 'next':
      case 'previous': {
        const forward = action.kind === 'next'
        write(action.slot, (result[action.slot]! + (forward ? 1 : 3)) % 4, forward)
        break
      }
      case 'refresh':
      case 'all':
        // Earlier writes may already have changed the partner's state.
        for (let i = 0; i < 9; i++) write(i, action.kind === 'all' ? action.state : result[i]!)
    }
    return result
  }
  return {
    available,
    hasShoes: (shoesType: number) => available[shoesType === 0 ? 7 : 8]!.length !== 0,
    change,
  }
}

export type AccessoryChange =
  { kind: 'slot'; slot: number } | { kind: 'all' } | { kind: 'category'; category: number }

/** Empty accessory slots still participate in category commands. An extended
 * status can carry more flags than the selected coordinate has records. */
export function accessoryStates(parts: readonly { readonly hideCategory: number }[]) {
  function count(category: number) {
    if (category !== 0 && category !== 1) return -1
    return parts.filter((part) => part.hideCategory === category).length
  }
  function change(previous: readonly boolean[], action: AccessoryChange, visible: boolean) {
    if (previous.length < parts.length) throw new Error('Missing accessory visibility flags')
    const result = previous.slice()
    switch (action.kind) {
      case 'slot':
        if (!Number.isInteger(action.slot) || action.slot < 0)
          throw new Error('Invalid accessory slot')
        if (action.slot < result.length) result[action.slot] = visible
        break
      case 'all':
        result.fill(visible)
        break
      case 'category':
        if (action.category === 0 || action.category === 1) {
          parts.forEach((part, i) => {
            if (part.hideCategory === action.category) result[i] = visible
          })
        }
    }
    return result
  }
  return { count, change }
}
