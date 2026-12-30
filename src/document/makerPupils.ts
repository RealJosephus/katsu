import { pupilKeys, type PupilKey } from '../formats/kk/labels'
import { makerPupils, type PupilTransforms } from '../scene/makerPupils'
import type { EyeRates } from '../scene/makerGaze'
import { makerFields, makerValue } from './maker'
import type { Asset, Workspace } from './workspace'

/** Only bind complete, non-shaking eyes. Slots are ordered by anatomical side. */
export function bindPupilControls(asset: Asset, slots: readonly number[]) {
  const available = makerFields(asset)
  if (
    asset.eyesShaking !== false ||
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
  let last:
    | { values: number[]; rates: EyeRates; transforms: ReadonlyMap<number, PupilTransforms> }
    | undefined
  return {
    fields,
    select(workspace: Workspace, rates: EyeRates) {
      if (workspace.selected?.asset !== asset) throw new Error('Unbound Maker pupil controls')
      const values = fields.map((field) => makerValue(workspace, field))
      if (
        last &&
        last.rates.left === rates.left &&
        last.rates.right === rates.right &&
        last.rates.vertical === rates.vertical &&
        values.every((v, i) => v === last!.values[i])
      )
        return last.transforms
      const input = {} as Record<PupilKey, number>
      for (const [i, key] of pupilKeys.entries()) input[key] = values[i]!
      const eyes = makerPupils(input, rates)
      const transforms = new Map(eyes.map((eye, i) => [slots[i]!, eye]))
      last = { values, rates: { ...rates }, transforms }
      return transforms
    },
  }
}
