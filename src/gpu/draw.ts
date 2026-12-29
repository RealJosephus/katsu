import shader from './probe.wgsl?raw'
import {
  planeBytes,
  probeHeight,
  probeWidth,
  rowBytes,
  verifyReadback,
  type ProbeReadback,
} from './readback'

const targets = ['r32uint', 'rgba8unorm', 'r32float'] as const
const depthFormat = 'depth24plus-stencil8'
const size = { width: probeWidth, height: probeHeight }

function rectangles() {
  // Bounds in pixels, normalized depth, object ID and two words of padding.
  const values = new Float32Array(4 * 8)
  values.set([0, 0, 6, 4, 0.875], 0) // Stencil mask
  values.set([0, 3, 6, 4, 0.5], 8) // Depth-only occluder
  values.set([0, 0, 4, 2, 0.25], 16) // Foreground
  values.set([2, 0, 8, 4, 0.75], 24) // Background
  const words = new Uint32Array(values.buffer)
  words[2 * 8 + 5] = 17
  words[3 * 8 + 5] = 0x0100002b
  return values
}

function renderPipeline(device: GPUDevice, module: GPUShaderModule, prepass: boolean) {
  const stencil: GPUStencilFaceState = prepass
    ? { compare: 'always', passOp: 'replace' }
    : { compare: 'equal' }
  return device.createRenderPipelineAsync({
    label: prepass ? 'Probe depth and stencil' : 'Probe picking and color',
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'project',
      buffers: [
        {
          arrayStride: 16,
          attributes: [
            { shaderLocation: 0, format: 'float32x3', offset: 0 },
            { shaderLocation: 1, format: 'uint32', offset: 12 },
          ],
        },
      ],
    },
    depthStencil: {
      format: depthFormat,
      depthWriteEnabled: true,
      depthCompare: 'less',
      stencilFront: stencil,
      stencilBack: stencil,
    },
    fragment: {
      module,
      entryPoint: 'shade',
      targets: targets.map((format) => ({ format, writeMask: prepass ? 0 : GPUColorWrite.ALL })),
    },
  })
}

/** Both feature levels exercise the same pipelines on the device's default limits. */
export async function drawProbe(device: GPUDevice, signal: AbortSignal): Promise<ProbeReadback> {
  const resources: Array<GPUBuffer | GPUTexture> = []
  function buffer(size: number, usage: GPUBufferUsageFlags) {
    const resource = device.createBuffer({ size, usage })
    resources.push(resource)
    return resource
  }
  function texture(format: GPUTextureFormat) {
    const resource = device.createTexture({
      format,
      size,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    })
    resources.push(resource)
    return resource
  }

  device.pushErrorScope('out-of-memory')
  device.pushErrorScope('internal')
  device.pushErrorScope('validation')
  try {
    const module = device.createShaderModule({ code: shader, label: 'GPU probe' })
    const [prepare, mask, paint] = await Promise.all([
      device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module, entryPoint: 'prepare' },
      }),
      renderPipeline(device, module, true),
      renderPipeline(device, module, false),
    ])
    signal.throwIfAborted()
    const input = rectangles()
    const usage = GPUBufferUsage
    const source = buffer(input.byteLength, usage.STORAGE | usage.COPY_DST)
    const vertices = buffer(4 * 6 * 16, usage.STORAGE | usage.VERTEX)
    const draws = buffer(4 * 16, usage.STORAGE | usage.INDIRECT)
    const staging = buffer(4 * planeBytes, usage.MAP_READ | usage.COPY_DST)
    const images = targets.map(texture)
    const depthStencil = texture(depthFormat)
    device.queue.writeBuffer(source, 0, input)
    const encoder = device.createCommandEncoder()
    const compute = encoder.beginComputePass()
    compute.setPipeline(prepare)
    compute.setBindGroup(
      0,
      device.createBindGroup({
        layout: prepare.getBindGroupLayout(0),
        entries: [source, vertices, draws].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      }),
    )
    compute.dispatchWorkgroups(4)
    compute.end()

    const pass = encoder.beginRenderPass({
      colorAttachments: images.map<GPURenderPassColorAttachment>((image) => ({
        view: image.createView(),
        loadOp: 'clear',
        storeOp: 'store',
        clearValue: [0, 0, 0, 0],
      })),
      depthStencilAttachment: {
        view: depthStencil.createView(),
        depthLoadOp: 'clear',
        depthClearValue: 1,
        depthStoreOp: 'store',
        stencilLoadOp: 'clear',
        stencilClearValue: 0,
        stencilStoreOp: 'store',
      },
    })
    pass.setVertexBuffer(0, vertices)
    pass.setStencilReference(0x5a)
    pass.setPipeline(mask)
    pass.drawIndirect(draws, 0)
    pass.drawIndirect(draws, 16)
    pass.setPipeline(paint)
    pass.drawIndirect(draws, 32)
    pass.drawIndirect(draws, 48)
    pass.end()

    // Depth24plus has no portable byte layout. Read visible fragment depths
    // from r32float and independently test occlusion against the depth buffer.
    const plane = (index: number) => ({
      buffer: staging,
      bytesPerRow: rowBytes,
      offset: index * planeBytes,
    })
    images.forEach((texture, i) => encoder.copyTextureToBuffer({ texture }, plane(i), size))
    encoder.copyTextureToBuffer({ texture: depthStencil, aspect: 'stencil-only' }, plane(3), size)
    device.queue.submit([encoder.finish()])
    await staging.mapAsync(GPUMapMode.READ)
    signal.throwIfAborted()
    return verifyReadback(staging.getMappedRange())
  } finally {
    for (const resource of resources) resource.destroy()
    const scopes = await Promise.all([
      device.popErrorScope(),
      device.popErrorScope(),
      device.popErrorScope(),
    ])
    const error = scopes.find((item) => item !== null)
    if (error) throw new Error(error.message)
  }
}
