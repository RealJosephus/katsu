import type { MakerSkinMaterial, MakerSkinSettings } from '../scene/makerSkin'
import { litVertexBuffers } from './makerLit'
import { createSurfaceBindings, createSurfacePipelines, validSurfaceLighting } from './makerSurface'
import { checkVector } from './skinInput'
import { packSkinAttributes } from './makerSkinInput'
import shader from './makerSkin.wgsl?raw'

const buffers: GPUVertexBufferLayout[] = [
  ...litVertexBuffers,
  {
    arrayStride: 28,
    attributes: [
      { shaderLocation: 5, offset: 0, format: 'float32x4' },
      { shaderLocation: 6, offset: 16, format: 'float32x2' },
      { shaderLocation: 7, offset: 24, format: 'unorm8x4' },
    ],
  },
]

export function createSkinLighting(
  device: GPUDevice,
  camera: GPUBindGroupLayout,
  base: GPUBindGroupLayout,
  shadow: GPUBindGroupLayout,
) {
  return createSurfacePipelines(device, camera, base, shadow, {
    name: 'Maker skin',
    shader,
    buffers,
    maps: 11,
  })
}

export function createSkinBindings(
  device: GPUDevice,
  pipelines: Awaited<ReturnType<typeof createSkinLighting>>,
  settings: MakerSkinSettings,
  buffer: (data: Float32Array, usage: number) => GPUBuffer,
  own: <T extends { destroy(): void }>(resource: T) => T,
) {
  const { flat, bind } = createSurfaceBindings(device, pipelines, settings.quality, buffer, own)
  return (skin: MakerSkinMaterial, group: GPUBindGroup, vertices: number) => {
    const { overlays, liquid, normal, detailNormal, detail, normalMask, line } = skin
    if (!validSurfaceLighting(skin) || typeof skin.eyeMakeup !== 'boolean' || overlays.length !== 3)
      throw new Error('Invalid Maker skin material')
    const maps = [
      detail,
      normal ?? flat,
      detailNormal ?? flat,
      normalMask,
      line,
      ...overlays,
      liquid?.color,
      liquid?.normal ?? flat,
      liquid?.regions,
    ]
    if (
      maps.some((map) => map && (!map.image || map.scaleOffset.length !== 4)) ||
      overlays.some((map) => map && map.color.length !== 4) ||
      [detail, normal, detailNormal, normalMask, line, liquid?.normal].some(
        (map) => map?.image.srgb,
      )
    )
      throw new Error('Invalid Maker skin maps')
    const uv = buffer(packSkinAttributes(skin, vertices), GPUBufferUsage.VERTEX)
    const params = new Float32Array([
      ...overlays.flatMap((map) => map?.color ?? [0, 0, 0, 0]),
      skin.firstSize,
      skin.resizeFirst,
      skin.firstMask,
      skin.firstGloss,
      ...skin.specular,
      skin.specularHeight,
      skin.specularPower,
      skin.nailPower,
      skin.directSpecular,
      skin.detailScale,
      skin.shadowExtend,
      skin.lineStrength,
      Number(skin.receiveShadows),
      skin.rimPower,
      skin.rimIntensity,
      Number(skin.eyeMakeup),
      liquid?.amounts[4] ?? 0,
      ...(liquid?.tiling ?? [0, 0, 1, 1]),
      ...(liquid?.amounts.slice(0, 4) ?? [0, 0, 0, 0]),
      ...maps.flatMap((m) => m?.scaleOffset ?? [1, 1, 0, 0]),
    ])
    checkVector(params, 84, 'skin material')
    return { ...bind(group, params, maps), uv }
  }
}

export type SkinBinding = ReturnType<ReturnType<typeof createSkinBindings>>
