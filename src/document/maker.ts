import type { SliderLimits } from '../formats/kk/sliderUnlocker'
import type { PupilKey } from '../formats/kk/labels'
import { lookControls } from '../formats/kk/tracking'
import { bustMaskKeys, standRateKey } from '../formats/kk/bustStatus'
import { currentValue, fieldIndex, type Asset, type Field, type Workspace } from './workspace'
import type { MakerDynamicControls } from '../scene/makerDynamicProfiles'
import type { MakerExpression } from '../scene/makerFace'

const f = Math.fround
const stock: SliderLimits = { minimum: 0, maximum: 1 }

export const makerPresets = [
  { archive: 'presets_m_00.unity3d', script: 'ill_Default_Male' },
  { archive: 'presets_f_00.unity3d', script: 'ill_Default_Female' },
] as const

export const bodyScalars = ['body.bustSoftness', 'body.bustWeight', 'body.areolaSize'] as const
export type MakerShape =
  | PupilKey
  | (typeof bodyScalars)[number]
  | 'face.cheekGlossPower'
  | 'face.detailPower'
  | 'body.detailPower'
  | 'body.skinGlossPower'
  | `b${number}`
  | `f${number}`

export function supportsMakerVersion(version: string) {
  return version === 'KK 0.0.0' || version === 'KK SP 0.0.0'
}

export function makerFields(asset: Asset) {
  if (
    asset.format !== 'card' ||
    asset.makerSex === undefined ||
    !supportsMakerVersion(asset.version)
  )
    throw new Error('Expected a KK character with a supported Maker profile')
  return fieldIndex(asset)
}

/** Read the initial character separately. Reset is independent of the loaded
 * card, pending edits and the last value that happened to be displayed. */
export function makerDefaults(asset: Asset) {
  const values = makerFields(asset)
  return {
    sex: asset.makerSex!,
    has: (id: MakerShape) => values.has(id),
    reset(id: MakerShape) {
      const field = values.get(id)
      if (typeof field?.value !== 'number') throw new Error('Missing Maker default: ' + id)
      return field.value
    },
  }
}

/** A live selection or a validated replacement awaiting publication. */
export type MakerSelection = Pick<Workspace, 'selected' | 'preview'>

export function makerValue(workspace: MakerSelection, field: Field) {
  const { preview, selected } = workspace
  if (!selected) throw new Error('Missing Maker selection')
  const value = preview?.field === field ? preview.value : currentValue(selected, field)
  if (typeof value !== 'number') throw new Error('Invalid Maker value')
  return value
}

const eyePatternKey = 'status.eyesPtn'
const browPatternKey = 'status.eyebrowPtn'
const mouthPatternKey = 'status.mouthPtn'
const eyeKey = 'status.eyesOpenMax'
const mouthKey = 'status.mouthOpenMax'
const blinkKey = 'status.eyesBlink'

/** Read all three physical controls from the same selection, including a live drag. */
export function makerDynamicState(workspace: MakerSelection): MakerDynamicControls {
  const item = workspace.selected
  if (!item) throw new Error('Missing Maker selection')
  const fields = makerFields(item.asset)
  function value(id: string) {
    const field = fields.get(id)
    if (!field) throw new Error('Missing Maker dynamics control: ' + id)
    return makerValue(workspace, field)
  }
  return {
    sex: item.asset.makerSex!,
    size: value('b4'),
    softness: value('body.bustSoftness'),
    weight: value('body.bustWeight'),
  }
}

/** Reading the stored mask is distinct from requesting a masked update. */
export function makerBustStatus(workspace: MakerSelection) {
  const item = workspace.selected
  if (!item) throw new Error('Missing Maker selection')
  const fields = makerFields(item.asset)
  const rate = fields.get(standRateKey)
  if (!rate) return
  const masks = [0, 0]
  for (const [i, id] of bustMaskKeys.entries()) {
    const field = fields.get(id)
    if (!field) throw new Error('Incomplete Maker bust mask')
    if (makerValue(workspace, field)) masks[Math.floor(i / 9)]! |= 1 << (i % 9)
  }
  return { left: masks[0]!, right: masks[1]!, standRate: makerValue(workspace, rate) }
}

export function expressionFields(fields: ReadonlyMap<string, Field>) {
  const eyes = fields.get(eyeKey),
    mouth = fields.get(mouthKey),
    blink = fields.get(blinkKey)
  if (eyes && mouth && blink)
    return {
      eyes,
      mouth,
      blink,
      eyePattern: fields.get(eyePatternKey),
      browPattern: fields.get(browPatternKey),
      mouthPattern: fields.get(mouthPatternKey),
    }
}

export function makerExpressionState(workspace: MakerSelection): MakerExpression {
  const item = workspace.selected
  const fields = item && expressionFields(makerFields(item.asset))
  if (!item || !fields) throw new Error('Missing Maker expression controls')
  let eyesLast = false
  for (const { field } of item.writes) {
    if (field === eyeKey || field === blinkKey) eyesLast = field === eyeKey
  }
  const live = workspace.preview
  if (live?.field === fields.eyes && !Object.is(currentValue(item, fields.eyes), live.value))
    eyesLast = true
  return {
    eyes: makerValue(workspace, fields.eyes),
    mouth: makerValue(workspace, fields.mouth),
    blink: makerValue(workspace, fields.blink) === 1,
    eyesLast,
    ...(fields.eyePattern && { eyePattern: makerValue(workspace, fields.eyePattern) }),
    ...(fields.browPattern && { browPattern: makerValue(workspace, fields.browPattern) }),
    ...(fields.mouthPattern && { mouthPattern: makerValue(workspace, fields.mouthPattern) }),
  }
}

/** Loading another character within Maker retains the active preview
 * settings. Opening a file as an independent document reads its own Status. */
export function replaceMakerCard(
  workspace: Workspace,
  asset: Asset,
  intent: ReturnType<Workspace['capture']>,
) {
  if (
    !workspace.accepts(intent) ||
    workspace.preview ||
    workspace.selected?.asset.makerSex !== asset.makerSex ||
    !expressionFields(makerFields(asset))
  )
    throw new Error('Incompatible Maker replacement')
  const state = makerExpressionState(workspace)
  const active = makerFields(workspace.selected!.asset)
  const tracking = Object.values(lookControls).flatMap(({ option, rate }) => {
    const selection = active.get(option)
    if (!selection) return []
    return [
      { field: option, value: makerValue(workspace, selection) },
      { field: rate, value: makerValue(workspace, active.get(rate)!) },
    ]
  })
  const eyes = { field: eyeKey, value: state.eyes }
  const blink = { field: blinkKey, value: Number(state.blink) }
  const bust =
    active.has(standRateKey) && makerFields(asset).has(standRateKey)
      ? [...bustMaskKeys, standRateKey].map((field) => ({
          field,
          value: makerValue(workspace, active.get(field)!),
        }))
      : []
  workspace.replace(asset, intent, [
    ...(state.eyesLast ? [blink, eyes] : [eyes, blink]),
    { field: mouthKey, value: state.mouth },
    ...(state.eyePattern === undefined ? [] : [{ field: eyePatternKey, value: state.eyePattern }]),
    ...(state.browPattern === undefined
      ? []
      : [{ field: browPatternKey, value: state.browPattern }]),
    ...(state.mouthPattern === undefined
      ? []
      : [{ field: mouthPatternKey, value: state.mouthPattern }]),
    ...tracking,
    ...bust,
  ])
}

export function makerRange(value: number, limits?: SliderLimits): SliderLimits {
  if (!limits) return stock
  return {
    minimum: Math.max(-5, Math.min(limits.minimum, Math.floor(value))),
    maximum: Math.min(5, Math.max(limits.maximum, Math.ceil(value))),
  }
}

export function makerPosition(value: number, { minimum, maximum }: SliderLimits) {
  return f(Math.min(maximum, Math.max(minimum, value)))
}

/** Slider Unlocker patches the numeric input for lower waist width but
 * leaves its base drag range at 0..1 on both pages. A full panel refresh
 * or numeric entry expands from those endpoints, independently of hip angle. */
export function makerFieldRange(field: Field, value: number, limits?: SliderLimits) {
  return makerRange(value, limits && field.id === 'b24' ? stock : limits)
}

/** Reading a control never runs the native change callback. In particular,
 * an out-of-range file value remains available to both the pose and writer. */
export function makerSliderState(
  workspace: Workspace,
  field: Field,
  limits?: SliderLimits,
  retained?: SliderLimits,
) {
  const effective = makerValue(workspace, field)
  const range = retained ?? makerFieldRange(field, effective, limits)
  return { stored: field.value, displayed: makerPosition(effective, range), effective, range }
}

export function makerPercent(value: number, limits?: SliderLimits) {
  const n = f(value) * 100
  if (!limits) return Math.trunc(f(n))
  // Extended sliders round the double-precision product to nearest, ties to even.
  const floor = Math.floor(n)
  return n - floor === 0.5 ? floor + Math.abs(floor % 2) : Math.round(n)
}

export function makerInput(text: string, limits?: SliderLimits) {
  return text.replace(/(?!^-)[^\d]/g, '').slice(0, limits ? 4 : 3)
}

export function makerSubmission(text: string, limits?: SliderLimits) {
  const n = Number(text)
  const value = Number.isFinite(n) ? f(f(n) / 100) : 0
  return makerPosition(value, limits ? { minimum: -5, maximum: 5 } : stock)
}

/** A drag owns only the preview it started. Changes of selection, document,
 * history or another controller taking over invalidate its pending release. */
export function makerGesture(workspace: Workspace, field: Field, range: SliderLimits) {
  if (workspace.preview || !workspace.selected?.asset.fields.includes(field)) return
  workspace.begin(field.id)
  const intent = workspace.capture()
  const active = () => workspace.accepts(intent) && workspace.preview?.field === field
  return {
    move(value: number) {
      if (!active()) return
      const next = makerPosition(value, range)
      // No callback when an out-of-range value is already at the displayed endpoint.
      if (next !== makerPosition(makerValue(workspace, field), range)) workspace.move(next)
    },
    finish() {
      if (active()) workspace.finish()
    },
    cancel() {
      if (active()) workspace.cancel()
    },
  }
}

/** Include live edits before release. A neutral press does not claim a
 * shared axis. A reopened card starts in the file's normal evaluation order. */
export function makerShapeState(workspace: MakerSelection) {
  const item = workspace.selected
  if (!item) throw new Error('Missing Maker selection')
  const fields = makerFields(item.asset)
  const values = new Float32Array(96)
  for (let i = 0; i < 96; i++) {
    const id = i < 44 ? 'b' + i : 'f' + (i - 44)
    const field = fields.get(id)
    if (!field) throw new Error('Missing Maker control: ' + id)
    values[i] = makerValue(workspace, field)
  }
  let widthLast = false
  for (const { field } of item.writes) {
    if (field === 'b22' || field === 'b23') widthLast = field === 'b22'
  }
  const live = workspace.preview
  if (live && !Object.is(currentValue(item, live.field), live.value)) {
    if (live.field.id === 'b22' || live.field.id === 'b23') widthLast = live.field.id === 'b22'
  }
  return { values, widthLast }
}
