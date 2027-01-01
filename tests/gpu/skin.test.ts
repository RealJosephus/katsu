import { expect, it } from 'vitest'
import { skinVertexLayout, type SkinSource } from '../../src/gpu/skin'
import {
  checkVector,
  gatherMatrices,
  indexSkin,
  skinBatch,
  skinWorkgroup,
} from '../../src/gpu/skinInput'

function source(): SkinSource {
  return {
    positions: Float32Array.of(0, 0, 2, 1, 0, 3),
    normals: Float32Array.of(1, 0, 0, 1, 0, 0),
    joints: Int32Array.of(3, 0, -1, 100000, 0, 3, 2, 3),
    weights: Float32Array.of(1.25, -0.25, 0, -0, 0.1, 0.2, 0.3, 0.4),
    inverseBind: new Float32Array(16 * 5),
  }
}

it('preserves signed input and compacts only referenced slots in first-use order', () => {
  const input = source()
  const before = structuredClone(input)
  const { indices, slots, vertexCount } = indexSkin(input)
  expect(vertexCount).toBe(2)
  expect(slots).toEqual([3, 0, 2])
  expect(Array.from(indices)).toEqual([0, 1, 0, 0, 1, 0, 2, 0])
  expect(input).toEqual(before)
})

it('accepts unmatched unused slots and reports missing or non-finite referenced matrices', () => {
  const { slots } = indexSkin(source())
  const world = new Float32Array(16 * 4)
  world.fill(NaN, 16, 32)
  world[16 * 3 + 13] = -4
  const packed = new Float32Array(16 * slots.length)
  expect(gatherMatrices(world, slots, packed, 'world')).toBe(1)
  expect(packed[13]).toBe(-4)
  expect(packed.every(Number.isFinite)).toBe(true)
  expect(() => gatherMatrices(world.subarray(0, 48), slots, packed, 'world')).toThrow(
    'Missing world matrix for joint 3',
  )
  expect(() => gatherMatrices(world.subarray(0, 63), slots, packed, 'world')).toThrow(
    'Invalid world matrix array',
  )
  world[35] = Infinity
  expect(() => gatherMatrices(world, slots, packed, 'world')).toThrow(
    'Non-finite world matrix for joint 2',
  )
})

it.each([-1, 5, 2147483647])('rejects joint %i even for a negative nonzero weight', (slot) => {
  const input = source()
  input.joints[1] = slot
  expect(() => indexSkin(input)).toThrow('Invalid joint ' + slot + ' at vertex 0, influence 1')
})

it('rejects inconsistent shapes, unusable palettes and non-finite input', () => {
  const input = source()
  expect(() => indexSkin({ ...input, positions: new Float32Array(2) })).toThrow('vertex count')
  expect(() => indexSkin({ ...input, positions: new Float32Array() })).toThrow('vertex count')
  expect(() => indexSkin({ ...input, joints: new Int32Array(7) })).toThrow('joint array')
  expect(() => indexSkin({ ...input, weights: new Float32Array(8) })).toThrow('No weighted joints')
  expect(() => indexSkin({ ...input, weights: new Float32Array(7) })).toThrow('weight length')
  expect(() => indexSkin({ ...input, normals: new Float32Array(7) })).toThrow('normal length')
  expect(() => indexSkin({ ...input, inverseBind: new Float32Array(79) })).toThrow('inverse bind')
  input.weights[4] = NaN
  expect(() => indexSkin(input)).toThrow('Non-finite weight at 4')
  expect(() => checkVector(Float32Array.of(1, Infinity, 0), 3, 'normal morph')).toThrow(
    'normal morph at 1',
  )
})

it('requires a complete signed tangent frame only for linear skins', () => {
  const input = source()
  const tangents = Float32Array.of(0, 1, 0, -1, 0, 1, 0, 1)
  const basis = { tangents, normals: 'linear' } as const
  expect(indexSkin({ ...input, basis }).slots).toEqual([3, 0, 2])
  expect(() => indexSkin({ ...input, basis, deforms: Uint8Array.of(3, 4) })).toThrow(/linear skin/)
  expect(() =>
    indexSkin({ ...input, basis: { ...basis, tangents: tangents.slice(0, 7) } }),
  ).toThrow(/tangent length/)
  tangents[7] = 0
  expect(() => indexSkin({ ...input, basis })).toThrow(/handedness/)
  tangents[7] = NaN
  expect(() => indexSkin({ ...input, basis })).toThrow(/Non-finite tangent/)
})

const limits = {
  maxStorageBuffersPerShaderStage: 4,
  maxBindingsPerBindGroup: 1000,
  maxStorageBufferBindingSize: 128 << 20,
  maxBufferSize: 256 << 20,
  minStorageBufferOffsetAlignment: 256,
  maxComputeWorkgroupsPerDimension: 65535,
  maxComputeInvocationsPerWorkgroup: 128,
  maxComputeWorkgroupSizeX: 128,
}

it('batches at the binding, dispatch and alignment limits while keeping a contiguous vertex stream', () => {
  expect(skinWorkgroup(limits)).toBe(64)
  expect(skinBatch(limits, 65537, 300)).toBe(65536)
  expect(skinBatch(limits, 65537, 300, false, true)).toBe(52424)
  expect(skinBatch({ ...limits, maxStorageBufferBindingSize: 79 * 64 }, 300, 20)).toBe(72)
  expect(skinBatch({ ...limits, maxStorageBufferBindingSize: 79 * 64 }, 79, 20)).toBe(79)
  const low = {
    ...limits,
    maxComputeWorkgroupsPerDimension: 3,
    maxComputeWorkgroupSizeX: 18,
    maxComputeInvocationsPerWorkgroup: 16,
  }
  expect(skinWorkgroup(low)).toBe(16)
  expect(skinBatch(low, 300, 16)).toBe(48)
  expect(() => skinBatch(low, 100, 49)).toThrow('palette')
  expect(() => skinBatch({ ...limits, maxBufferSize: 4096 }, 129, 4)).toThrow('stream')
  expect(() => skinBatch({ ...limits, maxStorageBufferBindingSize: 256 }, 5, 4)).toThrow('align')
  expect(() => skinWorkgroup({ ...limits, maxStorageBuffersPerShaderStage: 3 })).toThrow('bindings')
})

it('defines an ordinary position and normal vertex layout', () => {
  expect(skinVertexLayout).toEqual({
    arrayStride: 32,
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' },
      { shaderLocation: 1, offset: 16, format: 'float32x3' },
    ],
  })
})
