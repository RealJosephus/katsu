import type { MakerMesh, MakerSurface } from '../gpu/maker'
import type { MakerGlass } from './makerGlass'
import { makerTearName } from './makerHeadSlots'
import { headPart, headProperties, type MountedHead } from './makerHeadSurface'

/** The three levels are distinct skinned meshes with their own eye morphs.
 * Only the selected renderer participates in either camera or shadow draws. */
export function bindMakerTears(head: MountedHead, level: number, quality: MakerGlass['quality']) {
  const result = new Map<bigint, MakerMesh>()
  const name = makerTearName(level)
  if (!name) return result
  const { id, geometry, materials, indices, shadows } = headPart(head, name, 1)
  const p = headProperties(materials[0]!, 'toon_glasses_lod0')
  const { image: albedo, scaleOffset } = p.map('_MainTex')
  const ramp = p.map('_GlassRamp')
  const normal = p.map('_NormalMap')
  if (
    !geometry.basis ||
    shadows.receive ||
    !albedo?.srgb ||
    albedo.repeat ||
    !ramp.image?.srgb ||
    ramp.image.repeat ||
    (normal.image ? normal.image.srgb : normal.defaultTexture !== 'bump')
  )
    throw new Error('Unsupported Maker tear material: ' + name)
  const surface: MakerSurface = {
    indices,
    queue: p.queue,
    tint: p.color('_Color'),
    albedo,
    scaleOffset,
    castSolidShadows: shadows.casting === 1,
    glass: {
      quality,
      fourth: p.color('_Color4'),
      shadow: p.rgb('_ShadowColor'),
      inverse: p.scalar('_ColorInverse'),
      sort: p.scalar('_ColorSort'),
      rimPower: p.scalar('_RimPower'),
      ramp: { image: ramp.image, scaleOffset: ramp.scaleOffset },
      ...(normal.image && { normal: { image: normal.image, scaleOffset: normal.scaleOffset } }),
    },
  }
  result.set(id, { ...geometry, surfaces: [surface] })
  return result
}
