import shader from './skin.wgsl?raw'
import { packPlacement, placementBytes } from './placement'
import {
  checkVector,
  checkRigidPalette,
  gatherMatrices,
  indexSkin,
  skinBatch,
  skinWorkgroup,
  sourceStride,
  sdefStride,
  tangentStride,
  vertexStride,
  type SkinFrame,
  type SkinSource,
} from './skinInput'

export type { SkinFrame, SkinSource } from './skinInput'

export const skinVertexLayout: GPUVertexBufferLayout = {
  arrayStride: vertexStride,
  attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 16, format: 'float32x3' },
  ],
}

export interface SkinStream {
  /** Shared by all passes until the next revision or destruction of this part. */
  readonly buffer: GPUBuffer
  /** Optional second stream of tangent XYZW and unnormalized extrusion XYZ. */
  readonly basis?: GPUBuffer
  readonly vertexCount: number
  readonly revision: number
  readonly usedSlots: number
  readonly extraWorldSlots: number
  readonly extraBindSlots: number
}

export interface SkinPart {
  /** Submit all consumers of this stream before deforming it again. */
  deform(frame: SkinFrame, signal?: AbortSignal): SkinStream
  destroy(): void
}

export interface SkinPipeline {
  prepare(source: SkinSource, signal?: AbortSignal): SkinPart
}

interface Batch {
  readonly start: number
  readonly count: number
  readonly morph: GPUBuffer
  readonly group: GPUBindGroup
  readonly basisGroup?: GPUBindGroup
}

function packSource(source: SkinSource, indices: Uint32Array, start: number, count: number) {
  const stride = sourceStride + (source.sdef ? sdefStride : 0) + (source.basis ? tangentStride : 0)
  const data = new Float32Array(count * (stride / 4))
  const joints = new Uint32Array(data.buffer)
  if (source.basis)
    data.set(source.basis.tangents.subarray(start * 4, (start + count) * 4), count * 16)
  for (let i = 0; i < count; ++i) {
    const vertex = start + i
    const offset = i * 16
    joints[offset + 3] = source.deforms?.[vertex] ?? 0
    if (source.basis?.normals === 'linear') joints[offset + 7] = 1
    if (source.sdef && source.deforms?.[vertex] === 3) {
      const base = count * 16 + i * 12
      for (let c = 0; c < 3; c++) {
        data[base + c] = source.sdef.c[vertex * 3 + c]!
        data[base + 4 + c] = source.sdef.r0[vertex * 3 + c]!
        data[base + 8 + c] = source.sdef.r1[vertex * 3 + c]!
      }
    }
    for (let c = 0; c < 3; ++c) {
      data[offset + c] = source.positions[vertex * 3 + c]!
      data[offset + 4 + c] = source.normals[vertex * 3 + c]!
    }
    for (let c = 0; c < 4; ++c) {
      joints[offset + 8 + c] = indices[vertex * 4 + c]!
      data[offset + 12 + c] = source.weights[vertex * 4 + c]!
    }
  }
  return data
}

function packMorph(data: Float32Array, batch: Batch, frame: SkinFrame) {
  for (let i = 0; i < batch.count; ++i) {
    const offset = (batch.start + i) * 3
    for (let c = 0; c < 3; ++c) {
      data[8 * i + c] = frame.delta?.[offset + c] ?? 0
      data[8 * i + c + 4] = frame.normalDelta?.[offset + c] ?? 0
    }
  }
}

/** One pipeline per device. Both feature levels bind storage only in compute. */
export async function createSkinPipeline(device: GPUDevice): Promise<SkinPipeline> {
  const width = skinWorkgroup(device.limits)
  const module = device.createShaderModule({ code: shader, label: 'Vertex skinning' })
  const compute = (entryPoint: string) =>
    device.createComputePipelineAsync({
      label: 'Skin ' + entryPoint,
      layout: 'auto',
      compute: { module, entryPoint, constants: { width } },
    })
  const [compose, deform, directions] = await Promise.all([
    compute('compose'),
    compute('deform'),
    compute('directions'),
  ])
  const paletteLayout = compose.getBindGroupLayout(0)
  const meshLayout = deform.getBindGroupLayout(0)
  const basisLayout = directions.getBindGroupLayout(0)
  const groups = (count: number) => Math.ceil(count / width)
  const { queue, limits } = device
  const usage = GPUBufferUsage
  let lost = false
  void device.lost.then(() => {
    lost = true
  })

  function prepare(source: SkinSource, signal?: AbortSignal): SkinPart {
    signal?.throwIfAborted()
    if (lost) throw new Error('Skin device lost')
    const { vertexCount, indices, slots, rigid } = indexSkin(source)
    const batchSize = skinBatch(limits, vertexCount, slots.length, !!source.sdef, !!source.basis)
    const matrices = new Float32Array(slots.length * 16)
    const extraBindSlots = gatherMatrices(source.inverseBind, slots, matrices, 'inverse bind')
    checkRigidPalette(matrices, rigid)
    const owned: GPUBuffer[] = []
    let destroyed = false
    const destroy = () => {
      destroyed = true
      for (const resource of owned) resource.destroy()
      owned.length = 0
    }
    function buffer(label: string, size: number, flags: GPUBufferUsageFlags = usage.COPY_DST) {
      const resource = device.createBuffer({ label, size, usage: usage.STORAGE | flags })
      owned.push(resource)
      return resource
    }

    try {
      const inverse = buffer('Inverse bind', matrices.byteLength)
      const world = buffer('World pose', matrices.byteLength)
      const palette = buffer('Part palette', matrices.byteLength, 0)
      const placement = device.createBuffer({
        label: 'Instance placement',
        size: placementBytes,
        usage: usage.UNIFORM | usage.COPY_DST,
      })
      owned.push(placement)
      const output = buffer(
        'Skin stream',
        vertexCount * vertexStride,
        usage.VERTEX | usage.COPY_SRC,
      )
      const basis =
        source.basis &&
        buffer('Skin basis', vertexCount * vertexStride, usage.VERTEX | usage.COPY_SRC)
      queue.writeBuffer(inverse, 0, matrices)
      const paletteGroup = device.createBindGroup({
        layout: paletteLayout,
        entries: [world, inverse, palette].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      })
      const batches: Batch[] = []
      for (let start = 0; start < vertexCount; start += batchSize) {
        signal?.throwIfAborted()
        const count = Math.min(vertexCount - start, batchSize)
        const packed = packSource(source, indices, start, count)
        const input = buffer('Skin source', packed.byteLength)
        const morph = buffer('Local morphs', count * vertexStride)
        queue.writeBuffer(input, 0, packed)
        const bind = (layout: GPUBindGroupLayout, destination: GPUBuffer) =>
          device.createBindGroup({
            layout,
            entries: [
              { binding: 3, resource: { buffer: palette } },
              { binding: 4, resource: { buffer: input } },
              { binding: 5, resource: { buffer: morph } },
              {
                binding: 6,
                resource: {
                  buffer: destination,
                  offset: start * vertexStride,
                  size: count * vertexStride,
                },
              },
              { binding: 7, resource: { buffer: placement } },
            ],
          })
        batches.push({
          start,
          count,
          morph,
          group: bind(meshLayout, output),
          ...(basis && { basisGroup: bind(basisLayout, basis) }),
        })
      }

      let latest: SkinStream | undefined
      let scratch: Float32Array<ArrayBuffer> | undefined
      let hadMorph = false
      let wasPlaced = false
      return {
        destroy,
        deform(frame, request) {
          request?.throwIfAborted()
          if (destroyed || lost) throw new Error('Inactive skin part')
          const { revision, delta, normalDelta } = frame
          if (!Number.isSafeInteger(revision) || revision < 0)
            throw new RangeError('Invalid skin revision')
          if (latest && revision < latest.revision) throw new Error('Stale skin revision')
          if (latest?.revision === revision) return latest
          const extraWorldSlots = gatherMatrices(frame.world, slots, matrices, 'world')
          checkRigidPalette(matrices, rigid)
          if (delta !== undefined) checkVector(delta, vertexCount * 3, 'position morph')
          if (normalDelta !== undefined) checkVector(normalDelta, vertexCount * 3, 'normal morph')

          const transform = frame.placement && packPlacement(frame.placement)
          const cmd = device.createCommandEncoder({ label: 'Skin part' })
          if (transform) queue.writeBuffer(placement, 0, transform)
          else if (wasPlaced) cmd.clearBuffer(placement)
          queue.writeBuffer(world, 0, matrices)
          const hasMorph = delta !== undefined || normalDelta !== undefined
          if (hasMorph) {
            scratch ??= new Float32Array(batchSize * (vertexStride / 4))
            for (const batch of batches) {
              packMorph(scratch, batch, frame)
              queue.writeBuffer(batch.morph, 0, scratch, 0, batch.count * (vertexStride / 4))
            }
          } else if (hadMorph) {
            for (const batch of batches) cmd.clearBuffer(batch.morph)
          }
          const pass = cmd.beginComputePass()
          pass.setPipeline(compose)
          pass.setBindGroup(0, paletteGroup)
          pass.dispatchWorkgroups(groups(slots.length))
          pass.setPipeline(deform)
          for (const batch of batches) {
            pass.setBindGroup(0, batch.group)
            pass.dispatchWorkgroups(groups(batch.count))
          }
          if (basis) {
            pass.setPipeline(directions)
            for (const batch of batches) {
              pass.setBindGroup(0, batch.basisGroup!)
              pass.dispatchWorkgroups(groups(batch.count))
            }
          }
          pass.end()
          request?.throwIfAborted()
          queue.submit([cmd.finish()])
          hadMorph = hasMorph
          wasPlaced = !!transform
          latest = Object.freeze({
            buffer: output,
            ...(basis && { basis }),
            vertexCount,
            revision,
            usedSlots: slots.length,
            extraWorldSlots,
            extraBindSlots,
          })
          return latest
        },
      }
    } catch (error) {
      destroy()
      throw error
    }
  }
  return { prepare }
}
