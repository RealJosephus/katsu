import type { MakerTrackingMenus } from '../assets/makerTracking'
import { lookControls, lookLabels, lookSetting, type LookPart } from '../formats/kk/tracking'
import type { MakerLookSettings } from '../scene/makerLook'
import { makerFields, makerValue } from './maker'
import type { Asset, Workspace } from './workspace'

export function bindLookControls(asset: Asset, menus: MakerTrackingMenus) {
  const available = makerFields(asset)
  function bind(part: LookPart) {
    const option = available.get(lookControls[part].option)
    const rate = available.get(lookControls[part].rate)
    const menu = menus[part]
    if (
      !option ||
      option.look?.part !== part ||
      option.encoding !== 'fixint' ||
      !rate ||
      rate.encoding !== 'f32be' ||
      rate.unit !== 'weight' ||
      option.choices?.length !== lookLabels[part].length ||
      menu.length !== option.choices.length ||
      new Set(menu.map((row) => row.id)).size !== menu.length
    )
      throw new Error('Incomplete Maker tracking controls: ' + part)
    for (const row of menu) {
      const command = lookSetting(part, row.id)
      if (
        command.pattern !== row.pattern ||
        command.target !== row.target ||
        row.adjustable !== (command.target !== 0)
      )
        throw new Error('Mismatched Maker tracking command')
    }
    return { option, rate, menu }
  }
  const eyes = bind('eyes'),
    neck = bind('neck')
  return {
    fields: { eyes, neck },
    select(workspace: Workspace): MakerLookSettings {
      if (workspace.selected?.asset !== asset) throw new Error('Unbound Maker tracking controls')
      return {
        eyes: makerValue(workspace, eyes.option),
        eyesRate: makerValue(workspace, eyes.rate),
        neck: makerValue(workspace, neck.option),
        neckRate: makerValue(workspace, neck.rate),
      }
    },
  }
}

export type MakerLookFields = ReturnType<typeof bindLookControls>['fields']
