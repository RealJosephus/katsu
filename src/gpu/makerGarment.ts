import type { MakerGarmentMaterial } from '../scene/makerGarment'
import type { MakerLineSettings } from '../scene/makerEyeLight'
import { litVertexBuffers } from './makerLit'
import { createSurfaceBindings, createSurfacePipelines, validSurfaceLighting } from './makerSurface'
import { checkVector } from './skinInput'
import shader from './makerGarment.wgsl?raw'

export function createGarmentLighting(
  device: GPUDevice,
  camera: GPUBindGroupLayout,
  base: GPUBindGroupLayout,
  shadow: GPUBindGroupLayout,
) {
  return createSurfacePipelines(device, camera, base, shadow, {
    name: 'Maker garment',
    shader,
    buffers: litVertexBuffers,
    maps: 7,
  })
}

export function createGarmentBindings(
  device: GPUDevice,
  pipelines: Awaited<ReturnType<typeof createGarmentLighting>>,
  settings: MakerLineSettings,
  buffer: (data: Float32Array, usage: number) => GPUBuffer,
  own: <T extends { destroy(): void }>(resource: T) => T,
) {
  const { flat, bind } = createSurfaceBindings(device, pipelines, settings.quality, buffer, own)
  const white = { ...flat, image: { ...flat.image, pixels: Uint8Array.of(255, 255, 255, 255) } }
  return (garment: MakerGarmentMaterial, group: GPUBindGroup) => {
    const { liquid, normal, detail, line, alternateRamp } = garment
    if (!validSurfaceLighting(garment) || garment.shadow.length !== 3)
      throw new Error('Invalid Maker garment material')
    const maps = [
      detail,
      normal ?? flat,
      line,
      alternateRamp ?? white,
      liquid?.color,
      liquid?.normal ?? flat,
      liquid?.regions,
    ]
    // The alternate ramp and region weights may come from sRGB archives.
    if (
      maps.some((map) => map && (!map.image || map.scaleOffset.length !== 4)) ||
      [detail, normal, line, liquid?.normal].some((map) => map?.image.srgb)
    )
      throw new Error('Invalid Maker garment maps')
    const params = new Float32Array([
      ...garment.shadow,
      Number(garment.receiveShadows),
      ...garment.specular,
      garment.specularHeight,
      garment.specularPower,
      garment.nailPower,
      garment.directSpecular,
      garment.shadowExtend,
      garment.alternateExtend,
      garment.detailInk,
      garment.detailRamp,
      garment.rimPower,
      garment.rimIntensity,
      0,
      liquid?.amounts[4] ?? 0,
      ...(liquid?.tiling ?? [0, 0, 1, 1]),
      ...(liquid?.amounts.slice(0, 4) ?? [0, 0, 0, 0]),
      ...maps.flatMap((m) => m?.scaleOffset ?? [1, 1, 0, 0]),
    ])
    checkVector(params, 56, 'garment material')
    return bind(group, params, maps)
  }
}

export type GarmentBinding = ReturnType<ReturnType<typeof createGarmentBindings>>
