import { checkVector } from './skinInput'

export const placementBytes = 7 * 16

/**
 * Pack a column-major affine transform and three padded columns for normals.
 * The inverse transpose is scaled by a positive constant before normalization.
 * Computing its cofactors here avoids per-vertex work and float32 overflow.
 */
export function packPlacement(matrix: Float32Array) {
  checkVector(matrix, 16, 'instance transform')
  if (matrix[3] || matrix[7] || matrix[11] || matrix[15] !== 1)
    throw new RangeError('Expected an affine instance transform')

  const minors: number[] = []
  for (let column = 0; column < 3; column++) {
    const a = ((column + 1) % 3) * 4
    const b = ((column + 2) % 3) * 4
    for (let row = 0; row < 3; row++) {
      const i = (row + 1) % 3
      const j = (row + 2) % 3
      minors.push(matrix[a + i]! * matrix[b + j]! - matrix[a + j]! * matrix[b + i]!)
    }
    minors.push(0)
  }
  const determinant = matrix[0]! * minors[0]! + matrix[1]! * minors[1]! + matrix[2]! * minors[2]!
  const peak = Math.max(...minors.map(Math.abs))
  const size = Math.max(...Array.from(matrix.subarray(0, 12), Math.abs))
  // Reject a singular linear map or one without a reliable float32 inverse.
  if (Math.abs(determinant) <= size * peak * 2 ** -23)
    throw new RangeError('Singular or ill-conditioned instance transform')
  const result = new Float32Array(placementBytes / 4)
  result.set(matrix)
  result.set(
    minors.map((v) => (v * Math.sign(determinant)) / peak),
    16,
  )
  return result
}
