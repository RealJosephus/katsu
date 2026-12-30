import type { PackedReader } from './pack'

export type LookPart = 'eyes' | 'neck'

export const lookControls = {
  eyes: { option: 'status.eyesLook', rate: 'status.eyesTargetRate' },
  neck: { option: 'status.neckLook', rate: 'status.neckTargetRate' },
} as const

const directions = ['Up', 'Up right', 'Right', 'Down right', 'Down', 'Down left', 'Left', 'Up left']
const eyes = ['Camera', ...directions, 'Look away']
export const lookLabels: Readonly<Record<LookPart, readonly string[]>> = {
  eyes,
  neck: ['Animation', ...eyes],
}

/** The two controls use different pattern numbers for looking away. The
 * eight directional choices all use the same pattern as the camera. */
export function lookSetting(part: LookPart, id: number) {
  if (!Number.isInteger(id) || id < 0 || id >= lookLabels[part].length)
    throw new RangeError('Invalid Maker look option')
  if (part === 'neck' && id === 0) return { pattern: 3, target: 0, angle: 0 }
  if (id === lookLabels[part].length - 1)
    return { pattern: part === 'eyes' ? 3 : 2, target: 0, angle: 0 }
  const target = part === 'neck' ? id - 1 : id
  return { pattern: 1, target, angle: target ? 45 * (target - 1) : 0 }
}

export interface LookBinding {
  readonly part: LookPart
  readonly targetOffset: number
  readonly angleOffset: number
}

export type LookField = {
  readonly id: string
  readonly label: string
  readonly value: number
  readonly offset: number
} & (
  | { readonly encoding: 'fixint'; readonly look: LookBinding; readonly choices: readonly string[] }
  | { readonly encoding: 'f32be'; readonly unit: 'weight' }
)

/** Collect the linked properties regardless of their map order. Expose a
 * selection only when the entire tuple has an exact inverse in Maker. */
export function trackingFields() {
  const values = new Map<string, { value: number; offset: number }>()
  return {
    read(key: string, reader: PackedReader) {
      if (!/^(eyes|neck)(LookPtn|Target(Type|Angle|Range|Rate))$/.test(key)) return false
      const integer = key.endsWith('Ptn') || key.endsWith('Type')
      const tag = reader.peekTag()
      if (integer ? tag >= 0x80 : tag !== 0xca) return false
      const offset = reader.offset + (integer ? 0 : 1)
      values.set(key, { offset, value: integer ? reader.natural() : reader.float() })
      return true
    },
    finish() {
      const fields: LookField[] = []
      for (const part of ['eyes', 'neck'] as const) {
        const pattern = values.get(part + 'LookPtn')
        const target = values.get(part + 'TargetType')
        const angle = values.get(part + 'TargetAngle')
        const range = values.get(part + 'TargetRange')
        const rate = values.get(part + 'TargetRate')
        if (
          !pattern ||
          !target ||
          !angle ||
          range?.value !== 1 ||
          !rate ||
          rate.value < 0 ||
          rate.value > 1
        )
          continue
        const choices = lookLabels[part]
        const id = choices.findIndex((_, i) => {
          const s = lookSetting(part, i)
          return (
            s.pattern === pattern.value &&
            s.target === target.value &&
            Object.is(s.angle, angle.value)
          )
        })
        if (id === -1) continue
        fields.push(
          {
            id: lookControls[part].option,
            label: part === 'eyes' ? 'Gaze' : 'Head direction',
            value: id,
            encoding: 'fixint',
            offset: pattern.offset,
            choices,
            look: { part, targetOffset: target.offset, angleOffset: angle.offset },
          },
          {
            id: lookControls[part].rate,
            label: part === 'eyes' ? 'Gaze amount' : 'Head turn amount',
            encoding: 'f32be',
            unit: 'weight',
            ...rate,
          },
        )
      }
      return fields
    },
  }
}
