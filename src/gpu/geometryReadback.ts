import { unproject, type Bounds, type View } from '../scene/camera'
import type { GpuLease } from './probe'
import type { SkinStream } from './skin'
import { vertexStride } from './skinInput'

/** Mapped memory is valid only for the synchronous consumer. */
export async function readVertices<T>(
  lease: GpuLease,
  streams: readonly SkinStream[],
  consume: (data: Float32Array, stride: number) => T,
) {
  const { device, signal } = lease
  signal.throwIfAborted()
  const size = streams.reduce((sum, s) => sum + s.vertexCount * vertexStride, 0)
  if (!size || size > device.limits.maxBufferSize)
    throw new RangeError('Invalid geometry readback size')
  const staging = device.createBuffer({
    label: 'Deformed vertices',
    size,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  })
  try {
    const cmd = device.createCommandEncoder()
    let offset = 0
    for (const { buffer, vertexCount } of streams) {
      const length = vertexCount * vertexStride
      cmd.copyBufferToBuffer(buffer, 0, staging, offset, length)
      offset += length
    }
    device.queue.submit([cmd.finish()])
    await staging.mapAsync(GPUMapMode.READ)
    signal.throwIfAborted()
    return consume(new Float32Array(staging.getMappedRange()), vertexStride / 4)
  } finally {
    staging.destroy()
  }
}

/** One read when framing a new pose. Camera changes do not request new vertices. */
export function measure(lease: GpuLease, streams: readonly SkinStream[]) {
  return readVertices(lease, streams, (vertices, stride) => {
    let cursor = 0
    return streams.map(({ vertexCount }): Bounds => {
      const min: [number, number, number] = [Infinity, Infinity, Infinity]
      const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < vertexCount; i++, cursor += stride) {
        for (let j = 0; j < 3; j++) {
          const value = vertices[cursor + j]!
          if (!Number.isFinite(value)) throw new Error('Non-finite deformed position')
          min[j] = Math.min(min[j]!, value)
          max[j] = Math.max(max[j]!, value)
        }
      }
      return { min, max }
    })
  })
}

export function attachments(device: GPUDevice, width: number, height: number) {
  function texture(format: GPUTextureFormat, copy: boolean) {
    return device.createTexture({
      label: 'Geometry ' + format,
      format,
      size: [width, height],
      usage: GPUTextureUsage.RENDER_ATTACHMENT | (copy ? GPUTextureUsage.COPY_SRC : 0),
    })
  }
  const id = texture('r32uint', true)
  const z = texture('r32float', true)
  const depth = texture('depth32float', false)
  function destroy() {
    id.destroy()
    z.destroy()
    depth.destroy()
  }

  async function pick(lease: GpuLease, view: View, x: number, y: number) {
    lease.signal.throwIfAborted()
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height)
      throw new RangeError('Pick lies outside the viewport')
    const result = device.createBuffer({
      label: 'ID and depth',
      size: 8,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    try {
      const cmd = device.createCommandEncoder()
      for (const [index, texture] of [id, z].entries()) {
        cmd.copyTextureToBuffer(
          { texture, origin: [x, y] },
          { buffer: result, offset: 4 * index },
          [1, 1],
        )
      }
      device.queue.submit([cmd.finish()])
      await result.mapAsync(GPUMapMode.READ)
      lease.signal.throwIfAborted()
      const bytes = new DataView(result.getMappedRange())
      const objectId = bytes.getUint32(0, true)
      const depth = bytes.getFloat32(4, true)
      if (!objectId) return null
      if (!(depth >= 0 && depth <= 1)) throw new Error('Invalid picking depth')
      return { objectId, depth, position: unproject(view, x + 0.5, y + 0.5, depth) }
    } finally {
      result.destroy()
    }
  }
  return {
    width,
    height,
    id: id.createView(),
    z: z.createView(),
    depth: depth.createView(),
    pick,
    destroy,
  }
}
