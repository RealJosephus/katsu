/** Four influences per vertex. Matrices and joint slots belong to this part. */
export interface SkinSource {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly weights: Float32Array
  readonly joints: Int32Array
  readonly inverseBind: Float32Array
}

export interface SkinFrame {
  /** Increase on every change of pose, time or morph for this part. */
  readonly revision: number
  /** One column-major matrix per source bone slot, including any gaps. */
  readonly world: Float32Array
  /** Already weighted sums of local, three-component morph offsets. */
  readonly delta?: Float32Array
  readonly normalDelta?: Float32Array
}

export function checkVector(values: Float32Array, length: number, label: string) {
  if (!(values instanceof Float32Array) || values.length !== length)
    throw new RangeError('Invalid ' + label + ' length')
  for (let i = 0; i < length; ++i) {
    if (!Number.isFinite(values[i])) throw new RangeError('Non-finite ' + label + ' at ' + i)
  }
}

export function matrixCount(matrices: Float32Array, label: string) {
  if (!(matrices instanceof Float32Array) || matrices.length % 16)
    throw new RangeError('Invalid ' + label + ' matrix array')
  return matrices.length / 16
}

export function gatherMatrices(
  matrices: Float32Array,
  slots: readonly number[],
  output: Float32Array,
  label: string,
) {
  const count = matrixCount(matrices, label)
  for (let i = 0; i < slots.length; ++i) {
    const slot = slots[i]!
    if (slot >= count) throw new RangeError('Missing ' + label + ' matrix for joint ' + slot)
    for (let j = 0; j < 16; ++j) {
      const value = matrices[slot * 16 + j]!
      if (!Number.isFinite(value))
        throw new RangeError('Non-finite ' + label + ' matrix for joint ' + slot)
      output[i * 16 + j] = value
    }
  }
  return count - slots.length
}

/** Compact only the GPU copy. An unused slot need not have an associated matrix. */
export function indexSkin(source: SkinSource) {
  const { positions, normals, joints, weights, inverseBind } = source
  const vertexCount = positions.length / 3
  if (!Number.isInteger(vertexCount) || !vertexCount) throw new RangeError('Invalid vertex count')
  checkVector(positions, vertexCount * 3, 'position')
  checkVector(normals, vertexCount * 3, 'normal')
  checkVector(weights, vertexCount * 4, 'weight')
  if (!(joints instanceof Int32Array) || joints.length !== vertexCount * 4)
    throw new RangeError('Invalid joint array')
  const count = matrixCount(inverseBind, 'inverse bind')
  const compact = new Map<number, number>()
  const indices = new Uint32Array(joints.length)
  for (let i = 0; i < joints.length; ++i) {
    if (weights[i] === 0) continue
    const slot = joints[i]!
    if (slot < 0 || slot >= count)
      throw new RangeError(
        'Invalid joint ' + slot + ' at vertex ' + Math.floor(i / 4) + ', influence ' + (i % 4),
      )
    const dense = compact.get(slot) ?? compact.size
    indices[i] = dense
    compact.set(slot, dense)
  }
  if (!compact.size) throw new RangeError('No weighted joints in this part')
  return { vertexCount, indices, slots: [...compact.keys()] }
}

type Limits = Pick<
  GPUSupportedLimits,
  | 'maxStorageBufferBindingSize'
  | 'maxBufferSize'
  | 'minStorageBufferOffsetAlignment'
  | 'maxComputeWorkgroupsPerDimension'
  | 'maxComputeInvocationsPerWorkgroup'
  | 'maxComputeWorkgroupSizeX'
  | 'maxStorageBuffersPerShaderStage'
  | 'maxBindingsPerBindGroup'
>

export const sourceStride = 64
export const vertexStride = 32

export function skinWorkgroup(limits: Limits) {
  if (limits.maxStorageBuffersPerShaderStage < 4 || limits.maxBindingsPerBindGroup < 7)
    throw new RangeError('Insufficient WebGPU compute bindings for skinning')
  const width = Math.min(
    64,
    limits.maxComputeInvocationsPerWorkgroup,
    limits.maxComputeWorkgroupSizeX,
  )
  if (width < 1) throw new RangeError('No WebGPU compute invocations available')
  return width
}

export function skinBatch(limits: Limits, vertexCount: number, usedSlots: number) {
  const binding = Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)
  const dispatch = skinWorkgroup(limits) * limits.maxComputeWorkgroupsPerDimension
  if (usedSlots * 64 > binding || usedSlots > dispatch)
    throw new RangeError('The referenced skin palette exceeds WebGPU limits')
  if (vertexCount * vertexStride > limits.maxBufferSize)
    throw new RangeError('The skin vertex stream exceeds the device buffer limit')
  // Keep the staging allocation at most 4 MiB. Subsequent output bindings
  // must start at multiples of the device's storage offset alignment.
  const capacity = Math.min(65536, Math.floor(binding / sourceStride), dispatch)
  if (vertexCount <= capacity) return vertexCount
  const multiple = Math.max(1, limits.minStorageBufferOffsetAlignment / vertexStride)
  const batch = Math.floor(capacity / multiple) * multiple
  if (!batch) throw new RangeError('Cannot align skin batches within WebGPU limits')
  return batch
}
