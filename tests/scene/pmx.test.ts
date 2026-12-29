import { expect, test } from 'vitest'
import { readPmxScene } from '../../src/scene/pmx'
import { createPose } from '../../src/scene/pose'
import { indexSkin } from '../../src/gpu/skinInput'
import { fin } from '../formats/pmx/fin'

test.each([true, false])(
  'keeps reversed parents and isolates direct vertex morphs (legacy %s)',
  (legacy) => {
    const scene = readPmxScene(fin({ legacy }).bytes)
    const { rig, mesh, slots } = scene.parts[0]
    expect(slots).toEqual([0, 1])
    expect([...rig.nodes.keys()]).toEqual([1n, 0n])
    expect(rig.bones).toEqual([0n, 1n])
    expect(mesh.deforms).toEqual(legacy ? Uint8Array.of(1, 0, 2, 0) : Uint8Array.of(3, 0, 4, 0))
    expect(indexSkin(mesh).rigid).toEqual(legacy ? [] : [0, 1])
    expect(scene.morphs).toEqual([0])
    expect(mesh.submeshes).toEqual([
      { firstIndex: 0, indexCount: 3 },
      { firstIndex: 3, indexCount: 3 },
    ])
    const pose = createPose(scene)
    pose.weight(0, 0, 1.25)
    pose.rotate(1n, [0, 0, 90])
    const frame = pose.frames()[0]!
    expect(frame.delta).toEqual(Float32Array.of(0, 0, 0, 0, 0, 0, 0, 0.3125, 0, 0, 0, 0))
    expect(frame.world[1]).toBeCloseTo(1)
    expect(frame.world[17]).toBeCloseTo(1)
    pose.reset()
    expect(pose.frames()[0]!.world).toBe(rig.world)
    expect(pose.frames()[0]!.delta).toBeUndefined()
  },
)

test('rejects unusable deformation inputs before dispatch and does not invent a zero-mesh proxy', () => {
  expect(() => readPmxScene(fin({ empty: true }).bytes)).toThrow('No triangles')
  const { mesh } = readPmxScene(fin().bytes).parts[0]
  const { sdef, ...rest } = mesh
  expect(() => indexSkin(rest)).toThrow('Missing SDEF')
  expect(() => indexSkin({ ...mesh, sdef: { ...sdef!, c: Float32Array.of(1) } })).toThrow(
    'SDEF c length',
  )
  expect(() => indexSkin({ ...mesh, deforms: Uint8Array.of(3, 9, 4, 0) })).toThrow(
    'Unknown deformation',
  )
  expect(() => indexSkin({ ...mesh, deforms: Uint8Array.of(3) })).toThrow('tags')
  mesh.weights[8] = -0.5
  expect(() => indexSkin(mesh)).toThrow('QDEF weights')
  mesh.weights[0] = 0
  expect(() => indexSkin(mesh)).toThrow('SDEF weights')
})
