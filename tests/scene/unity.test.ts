import { expect, test } from 'vitest'
import { readSerializedFile } from '../../src/assets/serialized'
import { readMesh } from '../../src/assets/mesh'
import { memorySource } from '../../src/io/source'
import { sceneFixture } from '../assets/sceneFixture'
import { meshFixture, meshId } from '../assets/meshFixture'
import { child, parent } from '../assets/rigFixture'
import { linkPart, readRiggedScene, sceneTransfers } from '../../src/scene/unity'
import { createPose } from '../../src/scene/pose'
import { shapeEvaluator } from '../../src/scene/shapes'

async function open() {
  const source = memorySource(sceneFixture().file)
  return readRiggedScene(source, await readSerializedFile(source))
}

test('transfer buffers once, retaining renderer identities and signed PathIDs', async () => {
  const scene = await open()
  const a = scene.parts[0]!,
    b = scene.parts[1]!
  expect(a.slots).toEqual([0, 1])
  expect(a.mesh.name).toBe('Left')
  expect(b.mesh.name).toBe('Right')
  const shared = { parts: [a, b, { ...a, rig: { ...a.rig, rendererId: 3n } }] }
  const transfer = sceneTransfers(shared)
  expect(transfer.length).toBe(sceneTransfers(scene).length)
  const copy = structuredClone(shared, { transfer })
  expect(a.mesh.positions.byteLength).toBe(0)
  expect(b.rig.world.byteLength).toBe(0)
  expect(copy.parts[0]!.mesh).toBe(copy.parts[2]!.mesh)
  expect(copy.parts[0]!.mesh.positions.length).toBe(15)
  expect(copy.parts[0]!.rig.nodes.get(child)).toBe(copy.parts[1]!.rig.nodes.get(child))
  expect(copy.parts[0]!.rig.nodes.get(child)!.parent).toBe(parent)
})

test('apply a shared local rotation once to both slot orders and isolate renderer shapes', async () => {
  const scene = await open()
  const pose = createPose(scene)
  const original = pose.frames()
  pose.weight(0, 0, 50)
  pose.weight(0, 1, -125)
  const changed = pose.frames()
  expect(changed[0]!.revision).toBe(2)
  expect(changed[0]!.delta![0]).toBe(-0.25)
  expect(changed[0]!.delta![12]).toBeCloseTo(0.5)
  expect(changed[0]!.delta![13]).toBeCloseTo(0.8125)
  expect(changed[1]).toBe(original[1])
  pose.rotate(child, [0, 0, 90])
  pose.rotate(child, [0, 0, 90])
  const bent = pose.frames()
  expect(bent[0]!.revision).toBe(3)
  expect(bent[1]!.revision).toBe(2)
  expect(bent[0]!.delta).toBe(changed[0]!.delta)
  expect(bent[0]!.world[1]).toBeCloseTo(1)
  expect(bent[0]!.world[17]).toBe(0)
  expect(bent[1]!.world[17]).toBeCloseTo(1)
  expect(bent[1]!.world[1]).toBe(0)
  expect(pose.frames()[1]).toBe(bent[1])
  pose.rotate(parent, [90, 0, 0])
  expect(pose.frames()[0]!.world[2]).toBeCloseTo(1)
  pose.reset()
  expect(pose.getWeight(0, 1)).toBe(0)
  expect(pose.getRotation(child)).toEqual([0, 0, 0])
  const restored = pose.frames()
  expect(restored[0]!.delta).toBeUndefined()
  expect(restored[0]!.world).toBe(original[0]!.world)
  expect(restored[1]!.world).toBe(original[1]!.world)
  expect(() => pose.rotate(0n, [0, 0, 1])).toThrow('Unknown Transform')
  expect(() => pose.weight(0, 2, 1)).toThrow('Unknown part or channel')
  expect(() => pose.rotate(child, [0, Infinity, 1])).toThrow('Invalid rotation')
  expect(() => pose.weight(1, 1, 1e50)).toThrow('Invalid blend shape')
})

test('sample empty and sparse frames at, between and beyond full weights', async () => {
  const source = memorySource(meshFixture().bytes)
  const file = await readSerializedFile(source)
  await expect(readRiggedScene(source, file)).rejects.toThrow('No SkinnedMeshRenderer')
  await expect(readRiggedScene(source, file, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
  const { blendShapes } = await readMesh(source, file, meshId)
  const evaluate = shapeEvaluator(5, blendShapes)
  expect(evaluate(Float32Array.of(25))).toEqual({})
  const middle = evaluate(Float32Array.of(50, 150))
  expect(middle.delta![3]).toBe(0.5)
  expect(middle.delta![12]).toBe(2)
  expect(middle.delta![2]).toBe(1.5)
  expect(middle.normalDelta![13]).toBe(2)
  expect(evaluate(Float32Array.of(100)).delta![12]).toBe(6)
  expect(() => evaluate(Float32Array.of(NaN))).toThrow()
  const negative = shapeEvaluator(5, {
    ...blendShapes,
    fullWeights: Float32Array.of(-75, -25, 100),
  })
  expect(negative(Float32Array.of(-10)).delta![12]).toBeCloseTo(1.6)
  expect(() =>
    shapeEvaluator(5, { ...blendShapes, fullWeights: Float32Array.of(50, 50, 100) }),
  ).toThrow('Unordered')
})

test('reject stale origins, wrong pairings and missing weighted slots while ignoring unused slots', async () => {
  const { mesh, rig } = (await open()).parts[0]!
  expect(() => linkPart(mesh, { ...rig, origin: { ...rig.origin, version: 'other' } })).toThrow(
    'Source version',
  )
  expect(() => linkPart(mesh, { ...rig, meshId: -1n })).toThrow('does not belong')
  expect(() => linkPart(mesh, { ...rig, bones: [null, parent] })).toThrow('Missing weighted slot 0')
  expect(() => linkPart(mesh, { ...rig, bones: [child] })).toThrow('Missing weighted slot 1')
  expect(linkPart(mesh, { ...rig, bones: [child, parent, null] }).slots).toEqual([0, 1])
  expect(() => linkPart(mesh, { ...rig, blendShapeWeights: new Float32Array(3) })).toThrow(
    'More weights',
  )
})
