import type { EyePattern } from '../formats/kk/eyePatterns'
import type { ForegroundSettings } from '../formats/kk/foreground'

export type ForegroundLayer = 'brow' | 'sclera' | 'iris' | 'eyeline' | 'special' | 'frontHair'
/** The second upper eyeline material shares the mesh and visibility but
 * retains its source queue when the primary line moves in front of hair. */
export type MakerLayer = ForegroundLayer | 'eyelineShadow' | 'nose'

export interface MakerForeground extends ForegroundSettings {
  readonly pattern: number
  readonly special: boolean
  /** Last switch observed by each active special renderer, not its material queue. */
  readonly switches: number
}

function resolve(value: number, fallback: boolean) {
  if (value === 0) return fallback
  if (value === 1 || value === 2) return value === 2
  throw new RangeError('Invalid Maker foreground override')
}

/** A pattern change installs a new material at its default queue. The host
 * only reapplies the override when an active renderer sees its switch change.
 * Keep this state on the instance, independent of GPU frames and card bytes. */
export function makerForeground(
  previous: MakerForeground | undefined,
  pattern: EyePattern,
  eyeOverride: number,
  browOverride: number,
  settings: ForegroundSettings | null,
): MakerForeground {
  const eyes = resolve(eyeOverride, settings?.eyes ?? true)
  const brows = resolve(browOverride, settings?.brows ?? true)
  if (previous?.pattern === pattern.id && previous.eyes === eyes && previous.brows === brows)
    return previous
  let switches = previous?.switches ?? 0
  let special = false
  if (pattern.special) {
    const { slot } = pattern.special
    if (!Number.isInteger(slot) || slot < 0 || slot > 2)
      throw new RangeError('Invalid Maker foreground slot')
    const bit = 1 << slot
    // The dropdown activates the slot before the foreground callback runs.
    // For a combined edit it first observes the old flag, then the new one.
    const changed = Boolean(switches & bit) !== eyes || previous?.eyes !== eyes
    switches = eyes ? switches | bit : switches & ~bit
    special = eyes && (changed || (previous?.pattern === pattern.id && previous.special))
  }
  return { eyes, brows, pattern: pattern.id, switches, special }
}

export function foregroundQueue(layer: ForegroundLayer, state: MakerForeground) {
  switch (layer) {
    case 'frontHair':
      return 2850
    case 'brow':
      return state.brows ? 2800 : 2900
    case 'special':
      return state.special ? 2802 : 2902
    case 'sclera':
      return state.eyes ? 2801 : 2901
    case 'iris':
      return state.eyes ? 2802 : 2902
    case 'eyeline':
      return state.eyes ? 2803 : 2903
  }
}
