import type { MakerTexture } from '../assets/makerTextures'
import type { MakerSkinMaterial, MakerSkinSettings } from '../scene/makerSkin'
import { makerAnisotropy } from '../scene/makerEyeLight'
import { litVertexBuffers } from './makerLit'
import { makerDepth } from './makerLayers'
import { checkVector } from './skinInput'
import { packSkinAttributes } from './makerSkinInput'
import { uploadMakerTexture } from './texture'
import view from './makerView.wgsl?raw'
import surface from './makerSurface.wgsl?raw'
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

export async function createSkinLighting(
  device: GPUDevice,
  camera: GPUBindGroupLayout,
  base: GPUBindGroupLayout,
  shadow: GPUBindGroupLayout,
) {
  const module = device.createShaderModule({ code: view + surface + shader, label: 'Maker skin' })
  const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT
  const entries: GPUBindGroupLayoutEntry[] = [{ binding: 0, visibility: both, buffer: {} }]
  for (let i = 0; i < 11; i++) {
    const visibility = i === 0 ? both : GPUShaderStage.FRAGMENT
    entries.push(
      { binding: 2 * i + 1, visibility, sampler: {} },
      { binding: 2 * i + 2, visibility, texture: {} },
    )
  }
  const material = device.createBindGroupLayout({ entries })
  const layout = device.createPipelineLayout({ bindGroupLayouts: [camera, base, shadow, material] })
  function pipeline(outline: boolean) {
    return device.createRenderPipelineAsync({
      label: 'Maker skin ' + (outline ? 'outline' : 'forward'),
      layout,
      vertex: { module, entryPoint: outline ? 'expand' : 'project', buffers },
      primitive: { frontFace: 'ccw', cullMode: outline ? 'front' : 'none' },
      fragment: {
        module,
        entryPoint: outline ? 'outline' : 'forward',
        targets: [{ format: 'rgba16float' }],
      },
      depthStencil: makerDepth('opaque'),
    })
  }
  const [line, fill] = await Promise.all([pipeline(true), pipeline(false)])
  return { material, line, fill }
}

export function createSkinBindings(
  device: GPUDevice,
  pipelines: Awaited<ReturnType<typeof createSkinLighting>>,
  settings: MakerSkinSettings,
  buffer: (data: Float32Array, usage: number) => GPUBuffer,
  own: <T extends { destroy(): void }>(resource: T) => T,
) {
  const images = new Map<MakerTexture, ReturnType<typeof uploadMakerTexture>>()
  function constant(green: number, alpha: number): MakerTexture {
    return {
      width: 1,
      height: 1,
      srgb: false,
      format: 'rgba8',
      repeat: false,
      anisotropy: 0,
      pixels: Uint8Array.of(0, green, 0, alpha),
    }
  }
  const black = constant(0, 0)
  // The missing normal samples AG = 127/255. An exact half changes
  // which side of a ramp transition a grazing fragment occupies.
  const bump = constant(127, 127)
  const flat = { image: bump, scaleOffset: [1, 1, 0, 0] as const }
  function texture(image: MakerTexture) {
    let loaded = images.get(image)
    if (!loaded) {
      const aniso = makerAnisotropy(image.anisotropy ?? 1, settings.quality)
      loaded = own(uploadMakerTexture(device, image, aniso))
      images.set(image, loaded)
    }
    return loaded
  }
  return (skin: MakerSkinMaterial, group: GPUBindGroup, vertices: number) => {
    const { overlays, liquid, normal, detailNormal, detail, normalMask, line } = skin
    if (
      typeof skin.receiveShadows !== 'boolean' ||
      typeof skin.eyeMakeup !== 'boolean' ||
      overlays.length !== 3 ||
      skin.specular.length !== 4 ||
      (liquid &&
        (!liquid.color ||
          !liquid.normal ||
          !liquid.regions ||
          liquid.tiling.length !== 4 ||
          liquid.amounts.length !== 5))
    )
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
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: buffer(params, GPUBufferUsage.UNIFORM) } },
    ]
    for (const [i, map] of maps.entries()) {
      const { sampler, view } = texture(map?.image ?? black)
      entries.push(
        { binding: i * 2 + 1, resource: sampler },
        { binding: i * 2 + 2, resource: view },
      )
    }
    return {
      line: pipelines.line,
      fill: pipelines.fill,
      uv,
      group,
      skin: device.createBindGroup({ layout: pipelines.material, entries }),
    }
  }
}

export type SkinBinding = ReturnType<ReturnType<typeof createSkinBindings>>
