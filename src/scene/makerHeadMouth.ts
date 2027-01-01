import type { FaceFeatures } from '../formats/kk/facePreset'
import type { MakerMesh, MakerSurface } from '../gpu/maker'
import { headPart, headProperties, type MountedHead } from './makerHeadSurface'
import type { MakerItemMaterial } from './makerItem'

/** Inactive canines have no mesh slot. Keep the head tongue available
 * for the expression controller to switch against the body tongue. */
export function bindMakerHeadMouth(
  head: MountedHead,
  features: Pick<FaceFeatures, 'headId' | 'doubleTooth'>,
) {
  if (head.id !== features.headId || typeof features.doubleTooth !== 'boolean')
    throw new Error('Mismatched Maker mouth selection')
  const result = new Map<bigint, MakerMesh>()
  for (const name of ['cf_O_tooth', 'cf_O_canine', 'o_tang']) {
    if (name === 'cf_O_canine' && !features.doubleTooth) continue
    const part = headPart(head, name, 1)
    result.set(part.id, bindMakerMouthPart(part))
  }
  return result
}

export function bindMakerMouthPart({
  geometry,
  materials,
  indices,
  shadows,
}: ReturnType<typeof headPart>): MakerMesh {
  const { name } = geometry
  const p = headProperties(materials[0]!, 'main_item')
  const { image: albedo, scaleOffset } = p.map('_MainTex')
  function map(key: string) {
    const { image, scaleOffset } = p.map(key)
    if (!image) return
    if (image.srgb) throw new Error('Expected a linear Maker mouth map: ' + key)
    return { image, scaleOffset }
  }
  const colors = map('_ColorMask'),
    detail = map('_DetailMask'),
    normal = map('_NormalMap'),
    line = map('_LineMask'),
    alternateRamp = map('_AnotherRamp')
  if (
    !colors ||
    !detail ||
    (name === 'o_tang' ? !normal : !albedo) ||
    (albedo && !albedo.srgb) ||
    p.scalar('_Cutoff') !== 0.5
  )
    throw new Error('Invalid Maker mouth material: ' + name)
  const item: MakerItemMaterial = {
    castShadows: shadows.casting === 1,
    receiveShadows: shadows.receive,
    colors,
    detail,
    ...(normal && { normal }),
    ...(line && { line }),
    ...(alternateRamp && { alternateRamp }),
    second: p.rgb('_Color2'),
    third: p.rgb('_Color3'),
    shadow: p.rgb('_ShadowColor'),
    clock: p.vector('_Clock'),
    lineScale: p.scalar('_LineWidthS'),
    specularHeight: p.scalar('_SpeclarHeight'),
    specularPower: p.scalar('_SpecularPower'),
    directSpecular: p.scalar('_notusetexspecular'),
    rimPower: p.scalar('_rimpower'),
    rimIntensity: p.scalar('_rimV'),
    shadowExtend: p.scalar('_ShadowExtend'),
    alternateExtend: p.scalar('_ShadowExtendAnother'),
    alternateWeight: p.scalar('_AnotherRampFull'),
    detailInk: p.scalar('_DetailBLineG'),
    detailRamp: p.scalar('_DetailRLineR'),
  }
  const surface: MakerSurface = {
    indices,
    queue: p.queue,
    tint: p.color('_Color'),
    scaleOffset,
    ...(albedo && { albedo }),
    item,
  }
  return { ...geometry, surfaces: [surface] }
}
