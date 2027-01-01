import shader from './makerShadows.wgsl?raw'
import { skinVertexLayout } from './skin'
import { checkVector } from './skinInput'

export interface MakerShadowView {
  /** World to WebGPU light clip space, with zero at the near plane. */
  readonly clip: Float32Array
  /** Nonnegative depth displacement before division by clip W. */
  readonly bias: number
  readonly nearClamp: number
  /** Top-left pixel coordinates of this cascade in the atlas. */
  readonly rect: readonly [number, number, number, number]
}

export interface MakerShadowAtlas {
  readonly depth: GPUTexture
  readonly loadOp: GPULoadOp
  readonly views: readonly MakerShadowView[]
}

const viewBytes = 80
const maxCascades = 4

interface CasterMaterial {
  module: GPUShaderModule
  material: GPUBindGroupLayout
}

/** Use the same light-space vertex transform for every caster. Coverage
 * stays with the corresponding material and its own texture bindings. */
export async function createShadowPass(
  device: GPUDevice,
  hair: CasterMaterial | undefined,
  surface: CasterMaterial | undefined,
  item: CasterMaterial | undefined,
  solid: boolean,
) {
  const module = device.createShaderModule({ code: shader, label: 'Maker shadow projection' })
  const projection = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX,
        buffer: { hasDynamicOffset: true, minBindingSize: viewBytes },
      },
    ],
  })
  function pipeline(kind: string, input?: CasterMaterial) {
    // The fallback caster has no material inputs or fragment discard.
    const groups = input ? [projection, input.material] : [projection]
    return device.createRenderPipelineAsync({
      label: 'Maker ' + kind + ' shadow caster',
      layout: device.createPipelineLayout({ bindGroupLayouts: groups }),
      vertex: {
        module,
        entryPoint: 'projectCaster',
        buffers: [
          skinVertexLayout,
          { arrayStride: 8, attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x2' }] },
        ],
      },
      // The light projection keeps the original clockwise winding. Only
      // the camera's intermediate color target flips its vertical axis.
      primitive: { frontFace: 'cw', cullMode: 'none' },
      ...(input && { fragment: { module: input.module, entryPoint: 'cutout', targets: [] } }),
      depthStencil: {
        format: 'depth32float',
        depthWriteEnabled: true,
        depthCompare: 'less-equal',
        depthBias: 1,
        depthBiasSlopeScale: 1,
      },
    })
  }
  const [hairDepth, surfaceDepth, itemDepth, solidDepth] = await Promise.all([
    hair && pipeline('hair', hair),
    surface && pipeline('surface', surface),
    item && pipeline('item', item),
    solid ? pipeline('solid') : undefined,
  ])
  // Each cascade needs its own range until all draws have executed.
  const alignment = device.limits.minUniformBufferOffsetAlignment
  const stride = Math.ceil(viewBytes / alignment) * alignment
  const data = new Float32Array((stride * maxCascades) / 4)
  const buffer = device.createBuffer({
    size: data.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  const group = device.createBindGroup({
    layout: projection,
    entries: [{ binding: 0, resource: { buffer, size: viewBytes } }],
  })
  function draw(
    { depth, views, loadOp }: MakerShadowAtlas,
    render: (pass: GPURenderPassEncoder) => void,
  ) {
    if (
      depth.format !== 'depth32float' ||
      depth.dimension !== '2d' ||
      depth.depthOrArrayLayers !== 1 ||
      depth.sampleCount !== 1 ||
      !(depth.usage & GPUTextureUsage.RENDER_ATTACHMENT) ||
      (loadOp !== 'clear' && loadOp !== 'load') ||
      !views.length ||
      views.length > maxCascades
    )
      throw new Error('Invalid Maker shadow atlas')
    for (const [i, { clip, bias, nearClamp, rect }] of views.entries()) {
      checkVector(clip, 16, 'shadow projection')
      const [x, y, w, h] = rect
      if (
        rect.length !== 4 ||
        !rect.every(Number.isSafeInteger) ||
        x < 0 ||
        y < 0 ||
        w < 1 ||
        h < 1 ||
        x + w > depth.width ||
        y + h > depth.height ||
        !Number.isFinite(Math.fround(bias)) ||
        bias < 0 ||
        !Number.isFinite(nearClamp) ||
        nearClamp < 0 ||
        nearClamp > 1
      )
        throw new RangeError('Invalid Maker shadow view')
      const start = (i * stride) / 4
      data.set(clip, start)
      data[start + 16] = bias
      data[start + 17] = nearClamp
    }
    device.queue.writeBuffer(buffer, 0, data, 0, (views.length * stride) / 4)
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: depth.createView({ mipLevelCount: 1 }),
        depthLoadOp: loadOp,
        depthStoreOp: 'store',
        depthClearValue: 1,
      },
    })
    for (const [i, { rect }] of views.entries()) {
      pass.setViewport(...rect, 0, 1)
      pass.setScissorRect(...rect)
      pass.setBindGroup(0, group, [i * stride])
      render(pass)
    }
    pass.end()
    device.queue.submit([encoder.finish()])
  }
  return { draw, hairDepth, surfaceDepth, itemDepth, solidDepth, destroy: () => buffer.destroy() }
}
