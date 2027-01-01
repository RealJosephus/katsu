import { makerFields, makerValue, type MakerSelection } from './maker'
import type { Asset } from './workspace'

export const skinPowerKeys = [
  'face.detailPower',
  'face.cheekGlossPower',
  'body.detailPower',
  'body.skinGlossPower',
] as const

/** The two detail sliders have the same component name in the scene.
 * Their callbacks address different sections of Custom and different materials. */
export function bindSkinLighting(asset: Asset) {
  const available = makerFields(asset)
  function power(key: (typeof skinPowerKeys)[number]) {
    const field = available.get(key)
    if (!field || typeof field.value !== 'number' || field.encoding !== undefined)
      throw new Error('Missing Maker skin power: ' + key)
    return field
  }
  const faceDetail = power('face.detailPower')
  const cheekGloss = power('face.cheekGlossPower')
  const bodyDetail = power('body.detailPower')
  const bodyGloss = power('body.skinGlossPower')
  const lines = available.get('body.drawAddLine')
  if (lines?.encoding !== 'bool' || lines.unit !== 'flag')
    throw new Error('Missing Maker skin line switch')
  return {
    fields: { faceDetail, cheekGloss, bodyDetail, bodyGloss, lines },
    select(workspace: MakerSelection) {
      if (workspace.selected?.asset !== asset) throw new Error('Unbound Maker skin lighting')
      return {
        face: {
          detailScale: makerValue(workspace, faceDetail),
          specularPower: makerValue(workspace, cheekGloss),
        },
        body: {
          detailScale: makerValue(workspace, bodyDetail),
          specularPower: makerValue(workspace, bodyGloss),
          lineStrength: makerValue(workspace, lines),
        },
      }
    },
  }
}
