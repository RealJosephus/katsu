import type { MakerGlass } from '../scene/makerGlass'
import type { MakerEnvironment } from '../scene/makerHair'
import type { MakerSurface } from './maker'
import { makerDepth } from './makerLayers'
import { createLitTextures, litVertexBuffers } from './makerLit'
import { checkVector } from './skinInput'
import cameraSource from './makerView.wgsl?raw'
import shared from './makerLit.wgsl?raw'
import vertex from './makerLitVertex.wgsl?raw'
import shader from './makerGlass.wgsl?raw'

export async function createGlassPipeline(device: GPUDevice, camera: GPUBindGroupLayout) {
  const module = device.createShaderModule({
    code: cameraSource + shared + vertex + shader,
    label: 'Maker glass',
  })
  const visibility = GPUShaderStage.FRAGMENT
  const entries: GPUBindGroupLayoutEntry[] = [{ binding: 0, visibility, buffer: {} }]
  for (const binding of [1, 3, 5]) {
    entries.push(
      { binding, visibility, sampler: {} },
      { binding: binding + 1, visibility, texture: {} },
    )
  }
  const material = device.createBindGroupLayout({ entries })
  const component: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }
  const pipeline = await device.createRenderPipelineAsync({
    label: 'Maker glass forward',
    layout: device.createPipelineLayout({ bindGroupLayouts: [camera, material] }),
    vertex: { module, entryPoint: 'project', buffers: litVertexBuffers },
    primitive: { frontFace: 'ccw', cullMode: 'back' },
    fragment: {
      module,
      entryPoint: 'forward',
      targets: [{ format: 'rgba16float', blend: { color: component, alpha: component } }],
    },
    depthStencil: makerDepth('opaque'),
  })
  return { material, pipeline }
}

export function createGlassBindings(
  device: GPUDevice,
  { material, pipeline }: Awaited<ReturnType<typeof createGlassPipeline>>,
  { ambientShadow, ambientLight }: MakerEnvironment,
  buffer: (data: Float32Array, usage: number) => GPUBuffer,
  own: <T extends { destroy(): void }>(resource: T) => T,
) {
  if (!ambientLight || ambientLight.length !== 3 || ambientLight.some((c) => c < 0))
    throw new Error('Missing or invalid Maker glass ambient lighting')
  const cache = new Map<MakerGlass['quality'], ReturnType<typeof createLitTextures>>()
  return ({ albedo, scaleOffset, tint }: MakerSurface, glass: MakerGlass) => {
    const { quality, ramp, normal, fourth, shadow, inverse, sort, rimPower } = glass
    if (
      !albedo ||
      albedo instanceof Uint8Array ||
      !ramp?.image ||
      (normal && (!normal.image || normal.image.srgb || normal.scaleOffset.length !== 4)) ||
      ramp.scaleOffset.length !== 4 ||
      scaleOffset.length !== 4 ||
      tint.length !== 4 ||
      fourth.length !== 4 ||
      shadow.length !== 3 ||
      rimPower < 0
    )
      throw new Error('Invalid Maker glass material')
    const params = new Float32Array([
      ...tint,
      ...fourth,
      ...shadow,
      0,
      inverse,
      sort,
      rimPower,
      0,
      ...ambientShadow,
      ...ambientLight,
      0,
      ...scaleOffset,
      ...ramp.scaleOffset,
      ...(normal?.scaleOffset ?? [1, 1, 0, 0]),
    ])
    checkVector(params, 36, 'glass material')
    let textures = cache.get(quality)
    if (!textures) {
      textures = createLitTextures(device, quality, own)
      cache.set(quality, textures)
    }
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: buffer(params, GPUBufferUsage.UNIFORM) } },
    ]
    for (const [i, image] of [albedo, ramp.image, normal?.image ?? textures.bump].entries()) {
      const { view, sampler } = textures.texture(image)
      entries.push(
        { binding: i * 2 + 1, resource: sampler },
        { binding: i * 2 + 2, resource: view },
      )
    }
    return { glass: pipeline, group: device.createBindGroup({ layout: material, entries }) }
  }
}

export type GlassBinding = ReturnType<ReturnType<typeof createGlassBindings>>
