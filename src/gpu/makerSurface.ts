import type { MakerTextureMap } from '../assets/makerTextures'
import type { MakerSurfaceLighting } from '../scene/makerSurface'
import type { MakerLineSettings } from '../scene/makerEyeLight'
import { createLitTextures } from './makerLit'
import { makerDepth } from './makerLayers'
import view from './makerView.wgsl?raw'
import surface from './makerSurface.wgsl?raw'
import shared from './makerLit.wgsl?raw'

/** These passes reuse the base group's albedo and mask with the depth
 * pass. The first map in the lighting group also controls shell width. */
export async function createSurfacePipelines(
  device: GPUDevice,
  camera: GPUBindGroupLayout,
  base: GPUBindGroupLayout,
  shadow: GPUBindGroupLayout,
  {
    name,
    shader,
    buffers,
    maps,
  }: {
    name: string
    shader: string
    buffers: GPUVertexBufferLayout[]
    maps: number
  },
) {
  const module = device.createShaderModule({
    code: view + surface + shared + shader,
    label: name,
  })
  const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT
  const entries: GPUBindGroupLayoutEntry[] = [{ binding: 0, visibility: both, buffer: {} }]
  for (let i = 0; i < maps; i++) {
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
      label: name + ' ' + (outline ? 'outline' : 'forward'),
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

export function validSurfaceLighting(input: MakerSurfaceLighting) {
  const { liquid } = input
  return (
    typeof input.receiveShadows === 'boolean' &&
    input.specular.length === 4 &&
    (!liquid ||
      (!!liquid.color &&
        !!liquid.normal &&
        !!liquid.regions &&
        liquid.tiling.length === 4 &&
        liquid.amounts.length === 5))
  )
}

export function createSurfaceBindings(
  device: GPUDevice,
  pipelines: Awaited<ReturnType<typeof createSurfacePipelines>>,
  quality: MakerLineSettings['quality'],
  buffer: (data: Float32Array, usage: number) => GPUBuffer,
  own: <T extends { destroy(): void }>(resource: T) => T,
) {
  const { texture, black, bump } = createLitTextures(device, quality, own)
  const flat = { image: bump, scaleOffset: [1, 1, 0, 0] as const }
  function bind(
    group: GPUBindGroup,
    params: Float32Array | GPUBuffer,
    maps: readonly (MakerTextureMap | undefined)[],
  ) {
    const uniform = params instanceof Float32Array ? buffer(params, GPUBufferUsage.UNIFORM) : params
    const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer: uniform } }]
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
      group,
      lighting: device.createBindGroup({ layout: pipelines.material, entries }),
    }
  }
  return { flat, bind }
}
