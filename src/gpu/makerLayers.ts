import type { MakerLayer } from '../scene/makerForeground'
import { skinVertexLayout } from './skin'
import cameraSource from './makerView.wgsl?raw'
import shared from './makerLit.wgsl?raw'
import surfaceSource from './makerSurface.wgsl?raw'
import emblem from './makerEmblem.wgsl?raw'

export const makerDepthFormat = 'depth24plus-stencil8'
export const eyeStencil = 2
const component: GPUBlendComponent = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }
export const eyeBlend = { color: component, alpha: component }

type Pass = 'opaque' | 'eye' | 'special' | 'frontHair' | 'nose'

export function passFor(layer: MakerLayer | undefined): Pass {
  if (!layer) return 'opaque'
  return layer === 'frontHair' || layer === 'special' || layer === 'nose' ? layer : 'eye'
}

export function makerDepth(pass: Pass): GPUDepthStencilState {
  const stencil: GPUStencilFaceState =
    pass === 'frontHair'
      ? { compare: 'not-equal' }
      : pass === 'eye' || pass === 'special'
        ? { passOp: 'replace' }
        : {}
  return {
    format: makerDepthFormat,
    depthWriteEnabled: pass !== 'eye' && pass !== 'nose',
    depthCompare: 'less-equal',
    stencilFront: stencil,
    stencilBack: stencil,
  }
}

export function createEmblemPipeline(
  device: GPUDevice,
  camera: GPUBindGroupLayout,
  surface: GPUBindGroupLayout,
  shadow: GPUBindGroupLayout,
) {
  const module = device.createShaderModule({
    label: 'Maker emblem',
    code: cameraSource + shared + surfaceSource + emblem,
  })
  return device.createRenderPipelineAsync({
    label: 'Maker emblem forward',
    layout: device.createPipelineLayout({ bindGroupLayouts: [camera, surface, shadow] }),
    vertex: {
      module,
      entryPoint: 'project',
      buffers: [
        skinVertexLayout,
        { arrayStride: 8, attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x2' }] },
      ],
    },
    primitive: { frontFace: 'ccw', cullMode: 'back' },
    fragment: { module, entryPoint: 'forward', targets: [{ format: 'rgba16float' }] },
    depthStencil: makerDepth('opaque'),
  })
}

/** Share all three bind groups across depth and blend variants. Foreground
 * edits only change submission order, never the material or skinned stream. */
export async function createMakerLayers(
  device: GPUDevice,
  module: GPUShaderModule,
  layers: ReadonlySet<MakerLayer>,
) {
  const vertex = GPUShaderStage.VERTEX
  const fragment = GPUShaderStage.FRAGMENT
  const uniform = (visibility: number) => ({ binding: 0, visibility, buffer: {} })
  const sampler = { binding: 1, visibility: fragment, sampler: {} }
  const texture = (binding: number) => ({ binding, visibility: fragment, texture: {} })
  const camera = device.createBindGroupLayout({
    entries: [uniform(vertex | fragment), { ...sampler, binding: 2 }, texture(3)],
  })
  const surface = device.createBindGroupLayout({
    entries: [
      uniform(fragment),
      sampler,
      texture(2),
      texture(3),
      texture(4),
      { ...sampler, binding: 5 },
    ],
  })
  const shadow = device.createBindGroupLayout({ entries: [uniform(fragment), sampler, texture(2)] })
  const layout = device.createPipelineLayout({ bindGroupLayouts: [camera, surface, shadow] })
  const passes = new Set<Pass>(['opaque'])
  for (const layer of layers) if (layer !== 'iris') passes.add(passFor(layer))
  const pipelines = new Map<Pass, GPURenderPipeline>()
  await Promise.all(
    Array.from(passes, async (pass) => {
      const blend = pass === 'frontHair' || pass === 'eye' || pass === 'nose'
      const pipeline = await device.createRenderPipelineAsync({
        label: 'Maker base color: ' + pass,
        layout,
        vertex: {
          module,
          entryPoint: 'project',
          buffers: [
            skinVertexLayout,
            { arrayStride: 8, attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x2' }] },
            { arrayStride: 8, attributes: [{ shaderLocation: 3, offset: 0, format: 'float32x2' }] },
          ],
        },
        fragment: {
          module,
          entryPoint: 'baseColor',
          constants: {
            frontHair: Number(pass === 'frontHair'),
            eyeLayer: Number(pass === 'eye'),
            noseLine: Number(pass === 'nose'),
          },
          targets: [{ format: 'rgba16float', ...(blend && { blend: eyeBlend }) }],
        },
        primitive: {
          frontFace: 'ccw',
          cullMode: pass === 'eye' || pass === 'special' || pass === 'nose' ? 'back' : 'none',
        },
        depthStencil: makerDepth(pass),
      })
      pipelines.set(pass, pipeline)
    }),
  )
  return {
    camera,
    surface,
    shadow,
    pipeline: (layer: MakerLayer | undefined) => pipelines.get(passFor(layer))!,
  }
}
