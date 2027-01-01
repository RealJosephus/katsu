import type { MakerItemMaterial } from '../scene/makerItem'
import type { MakerLineSettings } from '../scene/makerEyeLight'
import type { Point } from '../scene/camera'
import type { MakerSurface } from './maker'
import { makerDepth } from './makerLayers'
import { createLitTextures, litVertexBuffers } from './makerLit'
import { checkVector } from './skinInput'
import cameraSource from './makerView.wgsl?raw'
import shared from './makerLit.wgsl?raw'
import vertex from './makerLitVertex.wgsl?raw'
import shader from './makerItem.wgsl?raw'

export async function createItemPipelines(
  device: GPUDevice,
  camera: GPUBindGroupLayout,
  shadow: GPUBindGroupLayout,
) {
  const module = device.createShaderModule({
    code: cameraSource + shared + vertex + shader,
    label: 'Maker item',
  })
  const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT
  const entries: GPUBindGroupLayoutEntry[] = [{ binding: 0, visibility: both, buffer: {} }]
  for (let i = 0; i < 6; i++) {
    // The shell samples the blue detail channel at the original vertex.
    const visibility = i === 1 ? both : GPUShaderStage.FRAGMENT
    entries.push(
      { binding: 2 * i + 1, visibility, sampler: {} },
      { binding: 2 * i + 2, visibility, texture: {} },
    )
  }
  const material = device.createBindGroupLayout({ entries })
  const layout = device.createPipelineLayout({ bindGroupLayouts: [camera, material, shadow] })
  const component: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }
  function pipeline(outline: boolean) {
    return device.createRenderPipelineAsync({
      label: 'Maker item ' + (outline ? 'outline' : 'forward'),
      layout,
      vertex: { module, entryPoint: outline ? 'expand' : 'project', buffers: litVertexBuffers },
      primitive: { frontFace: 'ccw', cullMode: outline ? 'front' : 'none' },
      fragment: {
        module,
        entryPoint: outline ? 'outline' : 'forward',
        targets: [
          {
            format: 'rgba16float',
            ...(!outline && { blend: { color: component, alpha: component } }),
          },
        ],
      },
      depthStencil: makerDepth('opaque'),
    })
  }
  const [line, fill] = await Promise.all([pipeline(true), pipeline(false)])
  return { module, material, line, fill }
}

export function createItemBindings(
  device: GPUDevice,
  pipelines: Awaited<ReturnType<typeof createItemPipelines>>,
  settings: MakerLineSettings,
  rim: Point,
  buffer: (data: Float32Array, usage: number) => GPUBuffer,
  own: <T extends { destroy(): void }>(resource: T) => T,
) {
  const { texture, black, bump } = createLitTextures(device, settings.quality, own)
  const white = { ...black, pixels: Uint8Array.of(255, 255, 255, 255) }
  return ({ tint, albedo, scaleOffset }: MakerSurface, item: MakerItemMaterial) => {
    const { detail, colors, normal, line, alternateRamp } = item
    const maps = [detail, colors, normal, line, alternateRamp]
    if (
      albedo instanceof Uint8Array ||
      maps.some((m) => m && (!m.image || m.image.srgb || m.scaleOffset.length !== 4))
    )
      throw new Error('Invalid Maker item maps')
    if (
      typeof item.castShadows !== 'boolean' ||
      typeof item.receiveShadows !== 'boolean' ||
      [item.second, item.third, item.shadow].some((v) => v.length !== 3) ||
      item.clock.length !== 4 ||
      tint.length !== 4 ||
      scaleOffset.length !== 4
    )
      throw new Error('Invalid Maker item material')
    const params = new Float32Array([
      ...tint,
      ...item.second,
      0,
      ...item.third,
      0,
      ...item.shadow,
      Number(item.receiveShadows),
      ...rim,
      item.rimIntensity,
      item.specularHeight,
      item.specularPower,
      item.directSpecular,
      item.rimPower,
      item.shadowExtend,
      item.alternateExtend,
      item.alternateWeight,
      item.lineScale,
      item.detailInk,
      item.detailRamp,
      0,
      0,
      ...item.clock,
      ...scaleOffset,
      ...maps.flatMap((m) => m?.scaleOffset ?? [1, 1, 0, 0]),
    ])
    checkVector(params, 60, 'item material')
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: buffer(params, GPUBufferUsage.UNIFORM) } },
    ]
    const images = [
      albedo ?? white,
      detail?.image ?? black,
      colors?.image ?? black,
      normal?.image ?? bump,
      line?.image ?? black,
      alternateRamp?.image ?? white,
    ]
    for (const [i, image] of images.entries()) {
      const { sampler, view } = texture(image)
      entries.push(
        { binding: i * 2 + 1, resource: sampler },
        { binding: i * 2 + 2, resource: view },
      )
    }
    return {
      line: pipelines.line,
      fill: pipelines.fill,
      castShadows: item.castShadows,
      group: device.createBindGroup({ layout: pipelines.material, entries }),
    }
  }
}

export type ItemBinding = ReturnType<ReturnType<typeof createItemBindings>>
