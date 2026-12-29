import { expect, test } from 'vitest'
import { packPlacement, placementBytes } from '../../src/gpu/placement'
import { skinWorkgroup } from '../../src/gpu/skinInput'

function placement() {
  return Float32Array.of(-2, 0, 0, 0, 1, 3, 0, 0, 0, 0, 4, 0, 5, -2, 7, 1)
}

test('pads the inverse transpose by column and preserves reflection and translation', () => {
  const matrix = placement()
  const data = packPlacement(matrix)
  expect(data.byteLength).toBe(placementBytes)
  expect(data.subarray(0, 16)).toEqual(matrix)
  matrix.fill(NaN)
  expect(data.subarray(0, 16)).toEqual(placement())
  const expected = [-1, 1 / 3, 0, 0, 0, 2 / 3, 0, 0, 0, 0, 0.5, 0]
  for (const [i, v] of expected.entries()) expect(data[16 + i]).toBeCloseTo(v, 7)
})

test.each([1e-24, 1e24])('keeps normalized directions finite at scale %s', (k) => {
  const matrix = placement()
  for (let i = 0; i < 12; i++) matrix[i] = matrix[i]! * k
  const data = packPlacement(matrix)
  expect(data.every(Number.isFinite)).toBe(true)
  expect(data[16]).toBe(-1)
  expect(data[21]).toBeCloseTo(2 / 3, 6)
})

test('rejects invalid placement without admitting a projective or effectively singular map', () => {
  const m = placement()
  expect(() => packPlacement(m.subarray(0, 15))).toThrow('length')
  for (const [index, value, reason] of [
    [15, 0, 'affine'],
    [3, 1, 'affine'],
    [12, Infinity, 'finite'],
    [5, 0, 'Singular'],
    [10, 1e-9, 'ill-conditioned'],
  ] as const) {
    const row = m.slice()
    row[index] = value
    expect(() => packPlacement(row)).toThrow(reason)
  }
  expect(() =>
    skinWorkgroup({
      maxStorageBuffersPerShaderStage: 4,
      maxBindingsPerBindGroup: 7,
      maxStorageBufferBindingSize: 1 << 20,
      maxBufferSize: 1 << 20,
      minStorageBufferOffsetAlignment: 256,
      maxComputeWorkgroupsPerDimension: 65535,
      maxComputeInvocationsPerWorkgroup: 128,
      maxComputeWorkgroupSizeX: 128,
    }),
  ).toThrow('bindings')
})
