import type { EyePattern } from '../formats/kk/eyePatterns'
import type { ForegroundLayer, MakerLayer } from './makerForeground'

type Special = NonNullable<EyePattern['special']>

export interface EyeSelection {
  readonly pattern: EyePattern
  readonly hidden: ReadonlySet<number>
  readonly specialSlot?: number
  readonly animated: boolean
}

const baseNames = ['cf_O_eyeline', 'cf_O_eyeline_low', 'cf_Ohitomi_L', 'cf_Ohitomi_R']
const irisNames = ['cf_Ohitomi_L02', 'cf_Ohitomi_R02']
export const specialEyeNames = ['cf_O_gag_eye_00', 'cf_O_gag_eye_01', 'cf_O_gag_eye_02'] as const

/** Resolve by renderer identity within the assembled head. The eye list uses
 * menu IDs, morph IDs and special renderer indices in different domains. */
export function bindMakerEyes(
  meshes: readonly { readonly name: string }[],
  patterns: readonly EyePattern[],
) {
  function slot(name: string) {
    const index = meshes.findIndex((m) => m.name === name)
    if (index < 0 || meshes.some((m, i) => i !== index && m.name === name))
      throw new Error('Unmatched Maker eye renderer: ' + name)
    return index
  }
  const base = baseNames.map(slot),
    iris = irisNames.map(slot),
    special = specialEyeNames.map(slot)
  const choices = new Map<number, EyeSelection>()
  for (const pattern of patterns) {
    const { id, showBase, showIris, special: effect } = pattern
    if (choices.has(id)) throw new Error('Duplicate Maker eye pattern')
    const specialSlot = effect && special[effect.slot]
    if (effect) {
      const [columns, rows, speed] = effect.tiles
      if (
        specialSlot === undefined ||
        columns !== 1 ||
        (rows !== 1 && rows !== 6) ||
        speed !== 1 ||
        effect.sway !== 0 ||
        ![effect.sizeSpeed, effect.sizeWidth, effect.angleSpeed].every(Number.isFinite)
      )
        throw new Error('Unsupported Maker eye animation: ' + id)
    }
    const hidden = new Set(special.filter((i) => i !== specialSlot))
    if (!showBase) for (const i of base) hidden.add(i)
    if (!showBase || !showIris) for (const i of iris) hidden.add(i)
    choices.set(id, {
      pattern,
      hidden,
      ...(specialSlot !== undefined && { specialSlot }),
      animated:
        !!effect &&
        (effect.tiles[1] !== 1 ||
          effect.angleSpeed !== 0 ||
          (effect.sizeSpeed !== 0 && effect.sizeWidth !== 0)),
    })
  }
  return {
    iris,
    special,
    /** A live foreground binding requires all layers of this head. Neither a
     * matching renderer name nor a queue alone identifies the material. */
    checkForeground(surfaces: readonly (readonly { layer?: MakerLayer }[])[]) {
      const brow = slot('cf_O_mayuge')
      const expected = new Map<number, ForegroundLayer>([
        [brow, 'brow'],
        [base[0]!, 'eyeline'],
        [base[1]!, 'eyeline'],
        [base[2]!, 'sclera'],
        [base[3]!, 'sclera'],
      ])
      for (const index of iris) expected.set(index, 'iris')
      for (const index of special) expected.set(index, 'special')
      let hair = false
      for (const [index, list] of surfaces.entries()) {
        const role = expected.get(index)
        if (role) {
          const paired =
            index === base[0] && list.length === 2 && list[1]?.layer === 'eyelineShadow'
          if ((!paired && list.length !== 1) || list[0]?.layer !== role)
            throw new Error('Unbound Maker foreground layer: ' + role)
          expected.delete(index)
        } else {
          for (const { layer } of list) {
            if (layer === 'frontHair') hair = true
            else if (layer && layer !== 'nose')
              throw new Error('Unexpected Maker foreground layer: ' + layer)
          }
        }
      }
      if (expected.size || surfaces.length !== meshes.length || !hair)
        throw new Error('Incomplete Maker foreground assembly')
    },
    select(id: number) {
      const choice = choices.get(id)
      if (!choice) throw new RangeError('Missing Maker eye pattern: ' + id)
      return choice
    },
  }
}

/** Unity shader time in seconds, independent of the blink and morph clocks.
 * Store a centered rotation and scale followed by the vertical atlas mapping. */
export function eyeTransform(effect: Special, seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('Invalid Maker eye clock')
  const time = Math.fround(seconds)
  const angle = -2 * Math.PI * effect.angleSpeed * time
  const scale = 1 + 2 * effect.sizeWidth * (1 + Math.sin(10 * effect.sizeSpeed * time))
  const rows = effect.tiles[1]!
  const frame = Math.round(Math.fround(time * rows)) % rows
  return [scale * Math.cos(angle), scale * Math.sin(angle), 1 / rows, frame / rows] as const
}
