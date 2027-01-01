import type { EyePattern } from '../formats/kk/eyePatterns'
import type { ForegroundSettings } from '../formats/kk/foreground'
import { makerForeground, type MakerForeground } from '../scene/makerForeground'
import { makerFields, makerValue, type MakerSelection } from './maker'
import type { Asset, Instance } from './workspace'

/** Queue history belongs to immutable edits, not a render frame. A duplicate
 * inherits the same starting snapshot and diverges on its first edit. */
export function bindForegroundControls(asset: Asset, settings: ForegroundSettings | null) {
  const fields = makerFields(asset)
  const eyes = fields.get('face.foregroundEyes')
  const brows = fields.get('face.foregroundEyebrow')
  if (
    !eyes ||
    !brows ||
    !fields.has('status.eyesPtn') ||
    eyes.choices?.length !== 3 ||
    brows.choices?.length !== 3
  )
    throw new Error('Missing Maker foreground controls')
  const history = new WeakMap<Instance['writes'], MakerForeground>()
  let last: MakerForeground | undefined
  let owner: string | undefined
  return {
    fields: { eyes, brows },
    select(workspace: MakerSelection, pattern: EyePattern) {
      const item = workspace.selected
      if (item?.asset !== asset) throw new Error('Unbound Maker foreground controls')
      const previous = history.get(item.writes) ?? (owner === item.id ? last : undefined)
      const next = makerForeground(
        previous,
        pattern,
        makerValue(workspace, eyes),
        makerValue(workspace, brows),
        settings,
      )
      if (!workspace.preview) {
        history.set(item.writes, next)
        last = next
        owner = item.id
      }
      return next
    },
  }
}
