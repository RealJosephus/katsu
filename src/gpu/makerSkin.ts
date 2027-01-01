import type {
  MakerSkinDetail,
  MakerSkinMaterial,
  MakerSkinResponse,
  MakerSkinSettings,
} from '../scene/makerSkin'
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
    // Skin.shine and Skin.response are adjacent vec4s. Keep the other
    // properties of this particular material intact across card edits.
    function response(values: MakerSkinResponse) {
      return [
        skin.specularHeight,
        values.specularPower,
        skin.nailPower,
        skin.directSpecular,
        values.detailScale,
        skin.shadowExtend,
        values.lineStrength,
        Number(skin.receiveShadows),
      ]
    }
    const header = [
      ...overlays.flatMap((map) => map?.color ?? [0, 0, 0, 0]),
      skin.firstSize,
      skin.resizeFirst,
      skin.firstMask,
      skin.firstGloss,
      ...skin.specular,
    ]
    const params = new Float32Array([
      ...header,
      ...response(skin),
      skin.rimPower,
      skin.rimIntensity,
      Number(skin.eyeMakeup),
      liquid?.amounts[4] ?? 0,
      ...(liquid?.tiling ?? [0, 0, 1, 1]),
      ...(liquid?.amounts.slice(0, 4) ?? [0, 0, 0, 0]),
      ...maps.flatMap((m) => m?.scaleOffset ?? [1, 1, 0, 0]),
    ])
    checkVector(params, 84, 'skin material')
    const uniform = buffer(params, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)
    const offset = header.length * Float32Array.BYTES_PER_ELEMENT
    function update(values: MakerSkinResponse) {
      const data = Float32Array.from(response(values))
      checkVector(data, 8, 'skin response')
      device.queue.writeBuffer(uniform, offset, data)
    }
    // Texture transforms belong to the material, not to the selection.
    // Publish the new group only after both image uploads have succeeded.
    function updateDetail(value: MakerSkinDetail | null) {
      if (value !== null && (value.normal?.srgb !== false || value.line?.srgb !== false))
        throw new Error('Invalid Maker skin detail maps')
      const next = maps.slice()
      next[2] = value
        ? { image: value.normal, scaleOffset: detailNormal?.scaleOffset ?? flat.scaleOffset }
        : flat
      next[4] = value
        ? { image: value.line, scaleOffset: line?.scaleOffset ?? flat.scaleOffset }
        : undefined
      binding.lighting = bind(group, uniform, next).lighting
    }
    const binding = { ...bind(group, uniform, maps), uv, update, updateDetail }
    return binding
  }
}

export type SkinBinding = ReturnType<ReturnType<typeof createSkinBindings>>
