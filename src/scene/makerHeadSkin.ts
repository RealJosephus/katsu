import type { MakerTexture } from '../assets/makerTextures'
import type { HeadState } from '../formats/kk/headState'
import type { MakerMesh, MakerSurface } from '../gpu/maker'
import { makerFaceSource, type FaceLayers } from './makerFaceBase'
import { headPart, headProperties, linearHeadColor, type MountedHead } from './makerHeadSurface'
import { makerLerp } from './makerMath'
import type { MakerSkinDetail, MakerSkinMaterial } from './makerSkin'

type Tint = MakerSurface['tint']
type Source = Parameters<typeof makerFaceSource>

export interface HeadSkinInputs {
  readonly template: Source[0]
  readonly base: Source[1]
  readonly colors: Source[3]
  readonly selection: FaceLayers & {
    readonly makeup: {
      readonly lipId: number
      readonly lipColor: Tint
      readonly lipGlossPower: number
      readonly eyeshadowId: number
      readonly eyeshadowColor: Tint
    }
    readonly textures: {
      readonly lip: MakerTexture | null
      readonly eyeshadow: MakerTexture | null
    }
  }
  readonly state: HeadState
  readonly lighting: Pick<MakerSkinMaterial, 'detailScale' | 'specularPower'>
  readonly detail: MakerSkinDetail | null
}

/** Rebuild the selected face on its own skinned mesh. The lip line and
 * cheek pigment are baked into the base. Lipstick, blush and eye shadow
 * instead follow three separate UV sets during the lighting pass. */
export function bindMakerHeadSkin(
  head: MountedHead,
  { template, base, colors, selection, state, lighting, detail }: HeadSkinInputs,
) {
  if (base.id !== head.id) throw new Error('Mismatched Maker skin head')
  const { id, mesh, geometry, materials, indices, shadows } = headPart(head, 'cf_O_face', 1)
  const p = headProperties(materials[0]!, 'main_skin')
  const [, uv2, uv3, uv4] = mesh.uv
  if (!uv2 || !uv3 || !uv4 || !geometry.basis || p.scalar('_Cutoff') !== 0.5)
    throw new Error('Unsupported Maker face geometry or coverage')
  function required(name: string, srgb: boolean) {
    const { image, scaleOffset } = p.map(name)
    if (image?.srgb !== srgb) throw new Error('Invalid Maker face texture: ' + name)
    return { image, scaleOffset }
  }
  function vacant(name: string, fallback: string) {
    const map = p.map(name)
    if (map.image || map.defaultTexture !== fallback)
      throw new Error('Unexpected Maker face texture: ' + name)
    return map.scaleOffset
  }
  function overlay(name: string, key: number, image: MakerTexture | null, color: Tint) {
    const scaleOffset = vacant(name, 'black')
    if ((key === 0) !== (image === null) || (image && !image.srgb))
      throw new Error('Mismatched Maker face overlay: ' + name)
    if (image) return { image, scaleOffset, color: linearHeadColor(color) }
  }
  const { makeup, textures } = selection
  const normalST = vacant('_NormalMapDetail', 'bump')
  const lineST = vacant('_LineMask', 'black')
  vacant('_AlphaMask', 'white')
  vacant('_NormalMap', 'bump')
  if (detail && (detail.normal.srgb || detail.line.srgb))
    throw new Error('Invalid Maker face detail maps')
  const blush = makerLerp(0, 0.2, state.blushRate)
  const skin: MakerSkinMaterial = {
    base: makerFaceSource(template, base, selection, colors),
    uv2,
    uv3,
    uv4,
    ...(mesh.colors && { colors: mesh.colors }),
    receiveShadows: shadows.receive,
    detail: required('_DetailMask', false),
    normalMask: required('_NormalMask', false),
    ...(detail && {
      detailNormal: { image: detail.normal, scaleOffset: normalST },
      line: { image: detail.line, scaleOffset: lineST },
    }),
    overlays: [
      overlay('_overtex1', makeup.lipId, textures.lip, makeup.lipColor),
      {
        ...required('_overtex2', true),
        color: [...p.rgb('_overcolor2'), state.blushEnabled ? blush : 0],
      },
      overlay('_overtex3', makeup.eyeshadowId, textures.eyeshadow, makeup.eyeshadowColor),
    ],
    eyeMakeup: true,
    firstSize: p.scalar('_nipsize'),
    resizeFirst: p.scalar('_nip'),
    firstMask: p.scalar('_tex1mask'),
    firstGloss: p.scalar('_nip_specular'),
    detailScale: lighting.detailScale,
    lineStrength: p.scalar('_linetexon'),
    shadowExtend: p.scalar('_ShadowExtend'),
    specular: p.color('_SpecularColor'),
    specularHeight: p.scalar('_SpeclarHeight'),
    specularPower: lighting.specularPower,
    // The face shader reuses the body's nail channel for lip gloss.
    nailPower: makeup.lipGlossPower,
    directSpecular: p.scalar('_notusetexspecular'),
    rimPower: p.scalar('_rimpower'),
    rimIntensity: p.scalar('_rimV'),
    liquid: {
      color: required('_Texture2', true),
      normal: required('_Texture3', false),
      regions: required('_liquidmask', false),
      tiling: p.vector('_LiquidTiling'),
      amounts: [
        p.scalar('_liquidftop'),
        p.scalar('_liquidfbot'),
        p.scalar('_liquidbtop'),
        p.scalar('_liquidbbot'),
        state.faceLiquid,
      ],
    },
  }
  const surface: MakerSurface = {
    indices,
    queue: p.queue,
    tint: [1, 1, 1, 1],
    scaleOffset: vacant('_MainTex', 'white'),
    skin,
    skinCoverage: {
      channels: [p.scalar('_alpha_a'), p.scalar('_alpha_b')],
      castShadows: shadows.casting === 1,
    },
  }
  return new Map<bigint, MakerMesh>([[id, { ...geometry, surfaces: [surface] }]])
}
