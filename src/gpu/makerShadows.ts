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

export async function createHairDepthPipeline(
  device: GPUDevice,
  module: GPUShaderModule,
  material: GPUBindGroupLayout,
  buffers: GPUVertexBufferLayout[],
) {
  const projection = device.createBindGroupLayout({
    entries: [
      {
        binding: 1,
        visibility: GPUShaderStage.VERTEX,
        buffer: { hasDynamicOffset: true, minBindingSize: viewBytes },
      },
    ],
  })
  const pipeline = await device.createRenderPipelineAsync({
    label: 'Maker hair shadow caster',
    layout: device.createPipelineLayout({ bindGroupLayouts: [projection, material] }),
    vertex: { module, entryPoint: 'projectCaster', buffers },
    primitive: { cullMode: 'none' },
    fragment: { module, entryPoint: 'cutout', targets: [] },
    depthStencil: {
      format: 'depth32float',
      depthWriteEnabled: true,
      depthCompare: 'less-equal',
      depthBias: 1,
      depthBiasSlopeScale: 1,
    },
  })
  return { projection, pipeline }
}

/** A directional light uses one projection or up to four atlas regions.
 * Each view needs its own uniform range until all draws have executed. */
export function createShadowPass(
  device: GPUDevice,
  { projection, pipeline }: Awaited<ReturnType<typeof createHairDepthPipeline>>,
) {
  const alignment = device.limits.minUniformBufferOffsetAlignment
  const stride = Math.ceil(viewBytes / alignment) * alignment
  const data = new Float32Array((stride * maxCascades) / 4)
  const buffer = device.createBuffer({
    size: data.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  const group = device.createBindGroup({
    layout: projection,
    entries: [{ binding: 1, resource: { buffer, size: viewBytes } }],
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
    pass.setPipeline(pipeline)
    for (const [i, { rect }] of views.entries()) {
      pass.setViewport(...rect, 0, 1)
      pass.setScissorRect(...rect)
      pass.setBindGroup(0, group, [i * stride])
      render(pass)
    }
    pass.end()
    device.queue.submit([encoder.finish()])
  }
  return { draw, destroy: () => buffer.destroy() }
}
