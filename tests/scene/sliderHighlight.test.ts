import { it, expect } from 'vitest'
import { highlightWeights } from '../../src/scene/sliderHighlight'

it('uses ordered repeated targets, truncates vertex color and clears stale contributions', () => {
  const paint = highlightWeights({
    bones: [7, 12],
    joints: Int32Array.of(0, 1, -1, -1, 1, 0, -1, -1),
    weights: Float32Array.of(0.125, 0.875, 0, 0, 1, 0, 0, 0),
  })
  const color = [1, 0.5, 0, 1] as const
  expect(Array.from(paint({ targets: [7], color })!)).toEqual([31, 15, 0, 255, 0, 0, 0, 255])
  expect(Array.from(paint({ targets: [7, 7], color })!)).toEqual([63, 31, 0, 255, 0, 0, 0, 255])
  expect(paint({ targets: [4], color })).toBeUndefined()
  expect(Array.from(paint({ targets: [12], color })!)).toEqual([223, 111, 0, 255, 255, 127, 0, 255])
  expect(() =>
    highlightWeights({
      bones: [-1],
      weights: Float32Array.of(1, 0, 0, 0),
      joints: new Int32Array(4),
    }),
  ).toThrow('Unbound')
})
