import shader from './geometry.wgsl?raw'
import { attachments, measure, readVertices } from './geometryReadback'
import { intersectSection } from '../scene/triangle'
import {
  createSkinPipeline,
  skinVertexLayout,
  type SkinSource,
  type SkinPart,
  type SkinFrame,
  type SkinStream,
} from './skin'
import type { GpuLease } from './probe'
import type { View } from '../scene/camera'

interface Section {
  readonly firstIndex: number
  readonly indexCount: number
}

export interface Drawable extends SkinSource {
  readonly indices: Uint16Array | Uint32Array
  readonly submeshes: readonly Section[]
}

interface Part {
  skin: SkinPart
  indices: Uint16Array | Uint32Array
  index: GPUBuffer
  format: GPUIndexFormat
  stream?: SkinStream
}

interface Surface extends Section {
  readonly part: number
  readonly section: number
  readonly id: number
}

export type Display = 'lit' | 'normals' | 'sections'

export interface Presentation {
  readonly mode: Display
  readonly selected: number
  readonly solo: number | null
}

async function pipelines(device: GPUDevice, format: GPUTextureFormat) {
  const module = device.createShaderModule({ label: 'Geometry inspection', code: shader })
  const group = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
    ],
  })
  const common = {
    layout: device.createPipelineLayout({ bindGroupLayouts: [group] }),
    vertex: { module, entryPoint: 'project', buffers: [skinVertexLayout] },
  }
  const [depth, color, skinning] = await Promise.all([
    device.createRenderPipelineAsync({
      ...common,
      label: 'Geometry depth',
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    }),
    device.createRenderPipelineAsync({
      ...common,
      label: 'Geometry inspection',
      depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'equal' },
      fragment: {
        module,
        entryPoint: 'inspect',
        targets: [{ format }, { format: 'r32uint' }, { format: 'r32float' }],
      },
    }),
    createSkinPipeline(device),
  ])
  return { depth, color, group, skinning }
}

function checkSource(source: Drawable) {
  const { indices, submeshes } = source
  if (
    !(indices instanceof Uint16Array || indices instanceof Uint32Array) ||
    !indices.length ||
    !submeshes.length
  )
    throw new Error('Empty or invalid triangle list')
  for (const { firstIndex, indexCount } of submeshes) {
    if (
      !Number.isSafeInteger(firstIndex) ||
      !Number.isSafeInteger(indexCount) ||
      firstIndex < 0 ||
      indexCount < 0 ||
      indexCount % 3 ||
      firstIndex + indexCount > indices.length
    )
      throw new RangeError('Invalid submesh range')
  }
  for (const index of indices)
    if (index >= source.positions.length / 3) throw new RangeError('Triangle index out of bounds')
}

/** The lease owns the device. Callers own the color attachment, which can also be offscreen. */
export async function createViewport(
  lease: GpuLease,
  format: GPUTextureFormat,
  sources: readonly Drawable[],
  surfaceIds?: readonly number[],
) {
  const { device, signal } = lease
  signal.throwIfAborted()
  if (!sources.length) throw new Error('No geometry')
  const surfaces: Surface[] = []
  const byId = new Map<number, Surface>()
  for (const [part, source] of sources.entries()) {
    checkSource(source)
    for (const [section, { firstIndex, indexCount }] of source.submeshes.entries()) {
      const id = surfaceIds ? surfaceIds[surfaces.length] : surfaces.length + 1
      if (id === undefined || !Number.isInteger(id) || id < 1 || id > 0xffffffff || byId.has(id))
        throw new RangeError('Invalid or duplicate surface ID')
      const surface = { id, part, section, firstIndex, indexCount }
      byId.set(id, surface)
      surfaces.push(surface)
    }
  }
  if (surfaceIds && surfaceIds.length !== surfaces.length)
    throw new RangeError('Unexpected surface IDs')
  const pipeline = await pipelines(device, format)
  signal.throwIfAborted()
  const uniform = new ArrayBuffer(128)
  const camera = device.createBuffer({
    label: 'Inspection camera',
    size: uniform.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  const bindings = device.createBindGroup({
    layout: pipeline.group,
    entries: [{ binding: 0, resource: { buffer: camera } }],
  })
  const parts: Part[] = []
  let targets: ReturnType<typeof attachments> | undefined
  let view: View | undefined
  let serial = 0
  let ready = false
  let destroyed = false
  function active() {
    signal.throwIfAborted()
    if (destroyed) throw new Error('Inactive geometry viewport')
  }

  function destroy() {
    if (destroyed) return
    destroyed = true
    signal.removeEventListener('abort', destroy)
    targets?.destroy()
    camera.destroy()
    for (const part of parts) {
      part.skin.destroy()
      part.index.destroy()
    }
  }

  try {
    for (const source of sources) {
      const size = Math.ceil(source.indices.byteLength / 4) * 4
      if (size > device.limits.maxBufferSize)
        throw new RangeError('Index buffer exceeds device limit')
      const skin = pipeline.skinning.prepare(source, signal)
      try {
        const index = device.createBuffer({
          size,
          usage: GPUBufferUsage.INDEX,
          mappedAtCreation: true,
          label: 'Mesh indices',
        })
        const narrow = source.indices instanceof Uint16Array
        parts.push({
          skin,
          index,
          indices: source.indices.slice(),
          format: narrow ? 'uint16' : 'uint32',
        })
        const array = narrow ? Uint16Array : Uint32Array
        new array(index.getMappedRange()).set(source.indices)
        index.unmap()
      } catch (error) {
        skin.destroy()
        throw error
      }
    }
  } catch (error) {
    destroy()
    throw error
  }
  signal.addEventListener('abort', destroy, { once: true })

  function update(frames: readonly SkinFrame[]) {
    active()
    ready = false
    view = undefined
    serial++
    if (frames.length !== parts.length) throw new RangeError('Incomplete pose')
    for (const [i, part] of parts.entries()) part.stream = part.skin.deform(frames[i]!, signal)
    ready = true
  }
  function streams() {
    if (!ready) throw new Error('No complete pose')
    return parts.map((p) => {
      if (!p.stream) throw new Error('Pose has not been evaluated')
      return p.stream
    })
  }
  async function bounds() {
    active()
    const pose = streams()
    const result = await measure(lease, pose)
    active()
    if (parts.some((p, i) => p.stream !== pose[i]))
      throw new DOMException('Pose changed', 'AbortError')
    return result
  }

  function draw(target: GPUTextureView, next: View, options: Presentation) {
    active()
    const pose = streams()
    const { width, height } = next
    if (width > device.limits.maxTextureDimension2D || height > device.limits.maxTextureDimension2D)
      throw new RangeError('Viewport exceeds the device limit')
    if (!targets || targets.width !== width || targets.height !== height) {
      targets?.destroy()
      targets = attachments(device, width, height)
    }
    const vectors = new Float32Array(uniform)
    vectors.set(next.matrix)
    vectors.set(next.right, 16)
    vectors.set(next.up, 20)
    vectors.set(next.forward, 24)
    const flags = new Uint32Array(uniform)
    flags[28] = options.selected
    flags[29] = options.mode === 'lit' ? 0 : options.mode === 'normals' ? 1 : 2
    device.queue.writeBuffer(camera, 0, uniform)
    const encoder = device.createCommandEncoder()
    const depth = targets.depth
    function render(pass: GPURenderPassEncoder, program: GPURenderPipeline) {
      pass.setPipeline(program)
      pass.setBindGroup(0, bindings)
      for (const surface of surfaces) {
        const { id, part, firstIndex, indexCount } = surface
        if (options.solo !== null && options.solo !== part) continue
        const resource = parts[part]!
        pass.setVertexBuffer(0, pose[part]!.buffer)
        pass.setIndexBuffer(resource.index, resource.format)
        pass.drawIndexed(indexCount, 1, firstIndex, 0, id)
      }
      pass.end()
    }
    render(
      encoder.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: depth,
          depthLoadOp: 'clear',
          depthClearValue: 1,
          depthStoreOp: 'store',
        },
      }),
      pipeline.depth,
    )
    // At identical depth the last draw replaces both color and ID.
    render(
      encoder.beginRenderPass({
        colorAttachments: [
          { view: target, loadOp: 'clear', storeOp: 'store', clearValue: [0.062, 0.082, 0.105, 1] },
          { view: targets.id, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
          { view: targets.z, loadOp: 'clear', storeOp: 'store', clearValue: [1, 0, 0, 0] },
        ],
        depthStencilAttachment: { view: depth, depthReadOnly: true },
      }),
      pipeline.color,
    )
    device.queue.submit([encoder.finish()])
    view = next
    serial++
  }

  async function pick(x: number, y: number) {
    active()
    if (!targets || !view) throw new Error('Draw the current pose before picking')
    const frame = serial
    const snapshot = view
    const sample = await targets.pick(lease, snapshot, x, y)
    active()
    if (serial !== frame) throw new DOMException('View changed', 'AbortError')
    if (!sample) return null
    const surface = byId.get(sample.objectId)
    if (!surface) throw new Error('Unknown surface in GPU readback')
    const part = parts[surface.part]!
    const hit = await readVertices(lease, [part.stream!], (vertices, stride) => {
      if (serial !== frame) throw new DOMException('View changed', 'AbortError')
      return intersectSection(
        snapshot,
        x,
        y,
        sample.depth,
        vertices,
        stride,
        part.indices,
        surface.firstIndex,
        surface.indexCount,
      )
    })
    active()
    if (serial !== frame) throw new DOMException('View changed', 'AbortError')
    return { ...sample, surface, hit }
  }
  return { update, bounds, draw, pick, destroy, surfaces: surfaces as readonly Surface[] }
}

export type Viewport = Awaited<ReturnType<typeof createViewport>>
export type PickResult = Awaited<ReturnType<Viewport['pick']>>
