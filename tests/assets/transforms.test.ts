import { expect, test } from 'vitest'
import { jointPalette, type TransformNode } from '../../src/assets/transforms'

test('resolves shared ancestors once per pose and gathers the palette in each part order', () => {
  const root: TransformNode = {
    id: 0n,
    parent: null,
    name: 'Root',
    position: [1, 2, 3],
    scale: [2, 3, 1],
    rotation: [0, 0, 0, 1],
  }
  const leaf: TransformNode = { ...root, id: 2n, parent: 0n, name: 'Leaf' }
  const nodes = new Map([
    [0n, root],
    [2n, leaf],
  ])
  const cache = new Map<bigint, Float64Array>()
  const visited: bigint[] = []
  function apply(node: TransformNode) {
    visited.push(node.id)
    return node.rotation
  }
  const first = jointPalette(nodes, [0n, 2n], cache, apply)
  const second = jointPalette(nodes, [2n, null, 2n, 0n], cache, apply)
  expect(visited).toEqual([0n, 2n])
  expect([...first.subarray(28)]).toEqual([3, 8, 6, 1])
  expect(second.subarray(0, 16)).toEqual(first.subarray(16))
  expect(second.subarray(16, 32)).toEqual(new Float32Array(16))
  expect(second.subarray(32, 48)).toEqual(first.subarray(16))
  expect(second.subarray(48)).toEqual(first.subarray(0, 16))
  expect(() => jointPalette(new Map([[2n, leaf]]), [2n], new Map())).toThrow('ancestor')
  expect(() => jointPalette(nodes, [1n], cache)).toThrow('Transform 1')
})
