import { pupilKeys, type PupilKey } from '../formats/kk/labels'
import {
  advancePupilShake,
  initialShake,
  makerIrisRotations,
  makerPupils,
  type PupilShake,
  type PupilTransforms,
} from '../scene/makerPupils'
import type { EyeRates } from '../scene/makerGaze'
import { makerFields, makerValue, type MakerSelection } from './maker'
import type { Asset } from './workspace'

/** Animated highlights require a host that advances both iris clocks.
 * Slots are ordered by anatomical side. */
export function bindPupilControls(asset: Asset, slots: readonly number[], animated = false) {
  const available = makerFields(asset)
  const tilt = available.get('f33')
  if (
    !tilt ||
    typeof tilt.value !== 'number' ||
    asset.eyesShaking === undefined ||
    (asset.eyesShaking && !animated) ||
    !available.has('status.eyesPtn') ||
    slots.length !== 2 ||
    slots[0] === slots[1] ||
    slots.some((index) => !Number.isSafeInteger(index) || index < 0)
  )
    throw new Error('Unsupported Maker pupil assembly')
  const fields = pupilKeys.map((key) => {
    const field = available.get(key)
    if (!field || typeof field.value !== 'number')
      throw new Error('Missing Maker pupil control: ' + key)
    return field
  })
  const shaking = asset.eyesShaking
  let owner: string | undefined
  let left: PupilShake = initialShake,
    right: PupilShake = initialShake
  let last:
    | {
        values: number[]
        tilt: number
        rates: EyeRates
        left: PupilShake['scale']
        right: PupilShake['scale']
        transforms: ReadonlyMap<number, PupilTransforms>
      }
    | undefined
  return {
    fields,
    shaking,
    select(workspace: MakerSelection, rates: EyeRates, seconds?: number) {
      if (workspace.selected?.asset !== asset) throw new Error('Unbound Maker pupil controls')
      if (owner !== workspace.selected.id) {
        owner = workspace.selected.id
        left = right = initialShake
        last = undefined
      }
      const a = left.scale,
        b = right.scale
      if (shaking) {
        if (seconds === undefined) throw new Error('Missing Maker pupil clock')
        left = advancePupilShake(left, true, seconds)
        right = advancePupilShake(right, true, seconds)
      }
      const values = fields.map((field) => makerValue(workspace, field))
      const currentTilt = makerValue(workspace, tilt)
      if (
        last &&
        last.tilt === currentTilt &&
        last.left === a &&
        last.right === b &&
        last.rates.left === rates.left &&
        last.rates.right === rates.right &&
        last.rates.vertical === rates.vertical &&
        values.every((v, i) => v === last!.values[i])
      )
        return last.transforms
      const input = {} as Record<PupilKey, number>
      for (const [i, key] of pupilKeys.entries()) input[key] = values[i]!
      const eyes = makerPupils(input, rates, shaking ? [a, b] : undefined)
      const rotations = makerIrisRotations(currentTilt)
      const transforms = new Map(
        eyes.map((eye, i) => [slots[i]!, { ...eye, rotation: rotations[i]! }]),
      )
      last = { values, tilt: currentTilt, rates: { ...rates }, left: a, right: b, transforms }
      return transforms
    },
  }
}
