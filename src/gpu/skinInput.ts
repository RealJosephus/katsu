/** Four influences per vertex. Matrices and joint slots belong to this part. */
export interface SkinSource {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly weights: Float32Array
  readonly joints: Int32Array
  readonly inverseBind: Float32Array
  /** Linear mesh basis. Skinned directions can follow bone scale directly,
   * while rigid mesh lighting uses the inverse transpose for its normals. */
  readonly basis?: {
    readonly tangents: Float32Array
    readonly normals: 'linear' | 'inverse-transpose'
  }
  /** PMX deformation tags in vertex order. Absent for ordinary linear skins. */
  readonly deforms?: Uint8Array
  readonly sdef?: { readonly c: Float32Array; readonly r0: Float32Array; readonly r1: Float32Array }
}

export interface SkinFrame {
  /** Increase on every change of pose, time, placement or morph for this part. */
  readonly revision: number
  /** Optional source-to-scene transform, applied once after skinning. */
  readonly placement?: Float32Array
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

/** SDEF and dual quaternions require rotations and translations without shear or scale. */
export function checkRigidPalette(data: Float32Array, active: readonly number[]) {
  for (const index of active) {
    const base = index * 16
    const x = data.subarray(base, base + 3),
      y = data.subarray(base + 4, base + 7),
      z = data.subarray(base + 8, base + 11)
    if (
      data[base + 3] !== 0 ||
      data[base + 7] !== 0 ||
      data[base + 11] !== 0 ||
      data[base + 15] !== 1 ||
      Math.abs(Math.hypot(...x) - 1) > 1e-5 ||
      Math.abs(Math.hypot(...y) - 1) > 1e-5 ||
      Math.abs(x[0]! * y[0]! + x[1]! * y[1]! + x[2]! * y[2]!) > 1e-5 ||
      Math.abs(x[1]! * y[2]! - x[2]! * y[1]! - z[0]!) > 1e-5 ||
      Math.abs(x[2]! * y[0]! - x[0]! * y[2]! - z[1]!) > 1e-5 ||
      Math.abs(x[0]! * y[1]! - x[1]! * y[0]! - z[2]!) > 1e-5
    )
      throw new RangeError('Non-rigid transform in SDEF or QDEF palette')
  }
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
  if (source.basis) {
    const { tangents, normals } = source.basis
    if (source.deforms || source.sdef || (normals !== 'linear' && normals !== 'inverse-transpose'))
      throw new RangeError('Expected a linear skin basis')
    checkVector(tangents, vertexCount * 4, 'tangent')
    for (let i = 3; i < tangents.length; i += 4)
      if (Math.abs(tangents[i]!) !== 1) throw new RangeError('Invalid tangent handedness')
  }
  if (source.deforms) {
    if (!(source.deforms instanceof Uint8Array) || source.deforms.length !== vertexCount)
      throw new RangeError('Invalid deformation tags')
    if (source.deforms.includes(3)) {
      if (!source.sdef) throw new RangeError('Missing SDEF parameters')
      for (const key of ['c', 'r0', 'r1'] as const)
        checkVector(source.sdef[key], vertexCount * 3, 'SDEF ' + key)
    }
    for (const [i, tag] of source.deforms.entries()) {
      if (tag > 4) throw new RangeError('Unknown deformation at vertex ' + i)
      const start = i * 4
      if (
        tag === 3 &&
        (weights[start + 2] ||
          weights[start + 3] ||
          Math.abs(weights[start]! + weights[start + 1]! - 1) > 1e-6)
      )
        throw new RangeError('Invalid SDEF weights at vertex ' + i)
      if (tag === 4) {
        const row = weights.subarray(start, start + 4)
        if (!row.some((x) => x > 0) || row.some((x) => x < 0))
          throw new RangeError('Invalid QDEF weights at vertex ' + i)
      }
    }
  }
  const count = matrixCount(inverseBind, 'inverse bind')
  const compact = new Map<number, number>()
  const rigid = new Set<number>()
  const indices = new Uint32Array(joints.length)
  for (let i = 0; i < joints.length; ++i) {
    if (weights[i] === 0) continue
    const slot = joints[i]!
    if (slot < 0 || slot >= count)
      throw new RangeError(
        'Invalid joint ' + slot + ' at vertex ' + Math.floor(i / 4) + ', influence ' + (i % 4),
      )
    const dense = compact.get(slot) ?? compact.size
    if ((source.deforms?.[Math.floor(i / 4)] ?? 0) >= 3) rigid.add(dense)
    indices[i] = dense
    compact.set(slot, dense)
  }
  if (!compact.size) throw new RangeError('No weighted joints in this part')
  return { vertexCount, indices, slots: [...compact.keys()], rigid: [...rigid] }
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
export const sdefStride = 48
export const tangentStride = 16
export const vertexStride = 32

export function skinWorkgroup(limits: Limits) {
  if (limits.maxStorageBuffersPerShaderStage < 4 || limits.maxBindingsPerBindGroup < 8)
    throw new RangeError('Insufficient WebGPU compute bindings for skinning')
  const width = Math.min(
    64,
    limits.maxComputeInvocationsPerWorkgroup,
    limits.maxComputeWorkgroupSizeX,
  )
  if (width < 1) throw new RangeError('No WebGPU compute invocations available')
  return width
}

export function skinBatch(
  limits: Limits,
  vertexCount: number,
  usedSlots: number,
  hasSdef = false,
  hasBasis = false,
) {
  const binding = Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize)
  const dispatch = skinWorkgroup(limits) * limits.maxComputeWorkgroupsPerDimension
  if (usedSlots * 64 > binding || usedSlots > dispatch)
    throw new RangeError('The referenced skin palette exceeds WebGPU limits')
  if (vertexCount * vertexStride > limits.maxBufferSize)
    throw new RangeError('The skin vertex stream exceeds the device buffer limit')
  // Keep the staging allocation at most 4 MiB. Subsequent output bindings
  // must start at multiples of the device's storage offset alignment.
  const stride = sourceStride + (hasSdef ? sdefStride : 0) + (hasBasis ? tangentStride : 0)
  const capacity = Math.min(Math.floor(Math.min(4 * 1024 * 1024, binding) / stride), dispatch)
  if (vertexCount <= capacity) return vertexCount
  const multiple = Math.max(1, limits.minStorageBufferOffsetAlignment / vertexStride)
  const batch = Math.floor(capacity / multiple) * multiple
  if (!batch) throw new RangeError('Cannot align skin batches within WebGPU limits')
  return batch
}
