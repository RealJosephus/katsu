import type { MakerTexture } from '../assets/makerTextures'
import type { MakerHair, MakerHairSettings } from '../scene/makerHair'
import { makerAnisotropy } from '../scene/makerEyeLight'
import type { Point } from '../scene/camera'
import type { MakerSurface } from './maker'
import { eyeBlend, makerDepth } from './makerLayers'
import { createHairDepthPipeline } from './makerShadows'
import { checkVector } from './skinInput'
import { skinVertexLayout } from './skin'
import { makerSampler, uploadMakerTexture } from './texture'
import shader from './makerHair.wgsl?raw'

const buffers: GPUVertexBufferLayout[] = [
  skinVertexLayout,
  { arrayStride: 8, attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x2' }] },
  {
    arrayStride: 32,
    attributes: [
      { shaderLocation: 3, offset: 0, format: 'float32x4' },
      { shaderLocation: 4, offset: 16, format: 'float32x3' },
    ],
  },
  { arrayStride: 8, attributes: [{ shaderLocation: 5, offset: 0, format: 'float32x2' }] },
]

export async function createHairPipelines(device: GPUDevice, camera: GPUBindGroupLayout) {
  const module = device.createShaderModule({ code: shader, label: 'Maker hair' })
  const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT
  const entries: GPUBindGroupLayoutEntry[] = [{ binding: 0, visibility: both, buffer: {} }]
  for (let i = 0; i < 7; i++) {
    const visibility = i === 0 || i === 1 || i === 3 ? both : GPUShaderStage.FRAGMENT
    entries.push(
      { binding: i * 2 + 1, visibility, sampler: {} },
      { binding: i * 2 + 2, visibility, texture: {} },
    )
  }
  const material = device.createBindGroupLayout({ entries })
  const shadow = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }],
  })
  const layout = device.createPipelineLayout({ bindGroupLayouts: [camera, material, shadow] })
  function pipeline(front: boolean, outline: boolean) {
    return device.createRenderPipelineAsync({
      label: 'Maker ' + (front ? 'front' : 'back') + ' hair ' + (outline ? 'outline' : 'forward'),
      layout,
      vertex: { module, entryPoint: outline ? 'expand' : 'project', buffers },
      primitive: { frontFace: 'ccw', cullMode: outline ? 'front' : 'none' },
      fragment: {
        module,
        entryPoint: outline ? 'outline' : 'forward',
        constants: outline ? {} : { bangs: Number(front) },
        targets: [{ format: 'rgba16float', ...(front && !outline && { blend: eyeBlend }) }],
      },
      depthStencil: makerDepth(front ? 'frontHair' : 'opaque'),
    })
  }
  const [backLine, backFill, frontLine, frontFill, caster] = await Promise.all([
    pipeline(false, true),
    pipeline(false, false),
    pipeline(true, true),
    pipeline(true, false),
    createHairDepthPipeline(device, module, material, buffers.slice(0, 2)),
  ])
  return { material, shadow, backLine, backFill, frontLine, frontFill, caster }
}

/** The screen mask is generated in HDR target row order. Never keep
 * sampling a previous frame's mask when a light or caster is disabled. */
export function hairShadowBinding(
  device: GPUDevice,
  layout: GPUBindGroupLayout,
  white: GPUTextureView,
) {
  const group = (resource: GPUTextureView) =>
    device.createBindGroup({ layout, entries: [{ binding: 0, resource }] })
  const unshadowed = group(white)
  const loaded = new WeakMap<GPUTexture, GPUBindGroup>()
  return (target: GPUTexture, mask?: GPUTexture) => {
    if (!mask) return unshadowed
    if (
      mask.format !== 'r8unorm' ||
      mask.width !== target.width ||
      mask.height !== target.height ||
      mask.dimension !== '2d' ||
      mask.depthOrArrayLayers !== 1 ||
      mask.sampleCount !== 1 ||
      !(mask.usage & GPUTextureUsage.TEXTURE_BINDING)
    )
      throw new Error('Invalid Maker screen shadow mask')
    let active = loaded.get(mask)
    if (!active) {
      active = group(mask.createView())
      loaded.set(mask, active)
    }
    return active
  }
}

export function createHairBindings(
  device: GPUDevice,
  pipelines: Awaited<ReturnType<typeof createHairPipelines>>,
  settings: MakerHairSettings,
  white: GPUTextureView,
  buffer: (data: Float32Array, usage: number) => GPUBuffer,
  own: <T extends { destroy(): void }>(resource: T) => T,
) {
  const images = new Map<MakerTexture, ReturnType<typeof uploadMakerTexture>>()
  const neutral = { view: white, sampler: makerSampler(device, false) }
  function texture(image: MakerTexture | undefined) {
    if (!image) return neutral
    let loaded = images.get(image)
    if (!loaded) {
      const aniso = makerAnisotropy(image.anisotropy ?? 1, settings.quality)
      loaded = own(uploadMakerTexture(device, image, aniso))
      images.set(image, loaded)
    }
    return loaded
  }
  return (surface: MakerSurface, hair: MakerHair, shade: Point, vertices: number) => {
    const { albedo, scaleOffset, tint, layer } = surface
    if (
      albedo instanceof Uint8Array ||
      surface.palette ||
      surface.mask ||
      (layer && layer !== 'frontHair')
    )
      throw new Error('Incompatible Maker hair material')
    if (
      typeof hair.castShadows !== 'boolean' ||
      typeof hair.receiveShadows !== 'boolean' ||
      !hair.colors?.image ||
      !hair.detail?.image ||
      !hair.gloss?.image ||
      [hair.alpha, hair.normal, hair.viewRamp].some((map) => map && !map.image)
    )
      throw new Error('Missing Maker hair material inputs')
    if (
      hair.colors.image.srgb ||
      hair.detail.image.srgb ||
      hair.alpha?.image.srgb ||
      hair.normal?.image.srgb ||
      hair.viewRamp?.image.srgb
    )
      throw new Error('Expected linear Maker hair masks')
    checkVector(hair.glossUV, vertices * 2, 'hair gloss coordinates')
    const uv = buffer(hair.glossUV, GPUBufferUsage.VERTEX)
    const maps = [hair.alpha, hair.colors, hair.detail, hair.gloss, hair.normal, hair.viewRamp]
    const params = new Float32Array([
      ...tint,
      ...hair.second,
      0,
      ...hair.third,
      0,
      ...shade,
      Number(!!hair.normal),
      ...hair.line,
      Number(hair.receiveShadows),
      hair.glossHeight,
      hair.rimPower,
      hair.rimIntensity,
      hair.shadowExtend,
      ...scaleOffset,
      ...maps.flatMap((m) => m?.scaleOffset ?? [1, 1, 0, 0]),
    ])
    checkVector(params, 52, 'hair material')
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: buffer(params, GPUBufferUsage.UNIFORM) } },
    ]
    for (const [i, image] of [albedo, ...maps.map((m) => m?.image)].entries()) {
      const { sampler, view } = texture(image)
      entries.push(
        { binding: i * 2 + 1, resource: sampler },
        { binding: i * 2 + 2, resource: view },
      )
    }
    return {
      castShadows: hair.castShadows,
      line: layer ? pipelines.frontLine : pipelines.backLine,
      fill: layer ? pipelines.frontFill : pipelines.backFill,
      uv,
      group: device.createBindGroup({ layout: pipelines.material, entries }),
    }
  }
}

export type HairBinding = ReturnType<ReturnType<typeof createHairBindings>>
