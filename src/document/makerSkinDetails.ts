import { skinDetailIds, type SkinPart } from '../formats/kk/skinDetails'
import { makerFields, makerValue } from './maker'
import type { Asset, Workspace } from './workspace'

export function bindSkinDetails(asset: Asset) {
  const available = makerFields(asset)
  function detail(part: SkinPart) {
    const field = available.get(part + '.detailId')
    if (field?.encoding !== 'fixint' || field.choices?.length !== skinDetailIds[part].length)
      throw new Error('Missing Maker skin detail: ' + part)
    return field
  }
  const fields = { face: detail('face'), body: detail('body') }
  return {
    fields,
    select(workspace: Workspace) {
      if (workspace.selected?.asset !== asset) throw new Error('Unbound Maker skin details')
      return {
        face: makerValue(workspace, fields.face),
        body: makerValue(workspace, fields.body),
      }
    },
  }
}
