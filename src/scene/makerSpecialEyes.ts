import type { MakerMesh } from '../gpu/maker'
import { specialEyeNames } from './makerEyes'
import { headPart, headProperties, type MountedHead } from './makerHeadSurface'

/** The prefab owns three dormant skins. Selecting an eye pattern supplies
 * the active slot's image and animation parameters at draw time. */
export function bindMakerSpecialEyes(head: MountedHead) {
  const result = new Map<bigint, MakerMesh>()
  for (const name of specialEyeNames) {
    const { id, geometry, indices, materials, shadows } = headPart(head, name, 1, 'inactive')
    const p = headProperties(materials[0]!, 'toon_textureanimation')
    const { image, scaleOffset } = p.map('_MainTex')
    if (
      shadows.casting !== 0 ||
      shadows.receive ||
      image ||
      scaleOffset.some((v, i) => v !== (i < 2 ? 1 : 0)) ||
      p.scalar('_Cutoff') !== 0.5 ||
      p.scalar('_yurayura') !== 0
    )
      throw new Error('Unsupported Maker special eye material: ' + name)
    result.set(id, {
      ...geometry,
      surfaces: [{ layer: 'special', indices, queue: p.queue, scaleOffset, tint: [1, 1, 1, 1] }],
    })
  }
  return result
}
