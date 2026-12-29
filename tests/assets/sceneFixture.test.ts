import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { readMesh, type UnityMesh } from '../../src/assets/mesh'
import { readObjectLinks } from '../../src/assets/objectLinks'
import { createRigReader, poseRig, type UnityRig } from '../../src/assets/rig'
import { readSerializedFile } from '../../src/assets/serialized'
import { readUnityDirectory, unityFile } from '../../src/assets/unity'
import { memorySource } from '../../src/io/source'
import { child, parent, renderer, second } from './rigFixture'
import { sceneFixture } from './sceneFixture'

// The two test meshes lie in XY. Project the complete weighted position including
// the optional sparse delta for one channel at its full weight.
function point(mesh: UnityMesh, rig: UnityRig, vertex: number, channel?: number) {
  let x = mesh.positions[vertex * 3]!
  let y = mesh.positions[vertex * 3 + 1]!
  if (channel !== undefined) {
    const shapes = mesh.blendShapes
    const frame = shapes.frames[shapes.channels[channel]!.frameIndex]!
    for (let i = frame.firstVertex; i < frame.firstVertex + frame.vertexCount; i++) {
      if (shapes.indices[i] === vertex) {
        x += shapes.positions[i * 3]!
        y += shapes.positions[i * 3 + 1]!
      }
    }
  }
  let u = 0,
    v = 0
  for (let i = vertex * 4; i < vertex * 4 + 4; i++) {
    const weight = mesh.weights[i]!
    if (!weight) continue
    const slot = mesh.joints[i]!
    const index = slot * 16
    const a = mesh.inverseBind,
      b = rig.world
    const px = x * a[index]! + y * a[index + 4]! + a[index + 12]!
    const py = x * a[index + 1]! + y * a[index + 5]! + a[index + 13]!
    u += weight * (px * b[index]! + py * b[index + 4]! + b[index + 12]!)
    v += weight * (px * b[index + 1]! + py * b[index + 5]! + b[index + 13]!)
  }
  return { x: u, y: v }
}

test('the scene opens as v17 or a UnityFS child with identical object bytes', async () => {
  const { file, bundle } = sceneFixture()
  const src = memorySource(bundle)
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  const directory = await readUnityDirectory(src, decode)
  expect(directory.files).toMatchObject([{ path: 'CAB-wings', size: file.length, flags: 4 }])
  const source = unityFile(src, directory, 0, decode)
  expect(await source.read(0, source.size)).toEqual(file)
  const metadata = await readSerializedFile(source)
  expect(metadata.objects.size).toBe(9)
  const reader = createRigReader(source, metadata)
  const left = await reader.read(renderer)
  const right = await reader.read(second)
  expect(left.nodes.get(parent)?.name).toBe('Pivot')
  expect(left.nodes.get(child)?.name).toBe('Hinge')
  expect(left.nodes.get(child)).toBe(right.nodes.get(child))
  expect(left.bones).toEqual([child, parent])
  expect(right.bones).toEqual([parent, child])
  for (const rig of [left, right]) {
    const mesh = await readMesh(source, metadata, rig.meshId)
    expect(mesh.name).toBe(rig.rendererId === renderer ? 'Left' : 'Right')
    expect((await readObjectLinks(source, metadata, rig.meshId)).name).toBe(mesh.name)
    expect(mesh.inverseBind.length).toBe(rig.bones.length * 16)
    expect(mesh.submeshes).toHaveLength(2)
    expect(rig.materials).toEqual([21n, 21n])
    expect(Array.from(rig.blendShapeWeights)).toEqual([0, 0])
    expect(mesh.blendShapes.channels.map((c) => c.name)).toEqual(['Open', 'Fold'])
    expect(Array.from(mesh.blendShapes.fullWeights)).toEqual([100, 100])
  }
})

test('all four triangles face the viewer along positive Z and respond to independent edits', async () => {
  const source = memorySource(sceneFixture().file)
  const file = await readSerializedFile(source)
  const reader = createRigReader(source, file)
  for (const id of [renderer, second]) {
    const rig = await reader.read(id)
    const mesh = await readMesh(source, file, rig.meshId)
    const sign = id === renderer ? -1 : 1
    expect(mesh.vertexCount).toBe(5)
    expect(mesh.indices.length).toBe(6)
    for (const start of [0, 3]) {
      const vertex = (i: number) => point(mesh, rig, mesh.indices[start + i]!)
      const a = vertex(0),
        b = vertex(1),
        c = vertex(2)
      const normalZ = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
      expect(normalZ).toBeLessThan(-1)
      expect(Math.sign(a.x + b.x + c.x)).toBe(sign)
      expect(Math.sign(a.y + b.y + c.y)).toBe(start === 0 ? 1 : -1)
    }
    const posed = poseRig(rig, new Map([[child, [0, 0, Math.SQRT1_2, Math.SQRT1_2]]]))
    const upper = point(mesh, rig, 0),
      lower = point(mesh, rig, 4)
    expect(upper.x).toBeCloseTo(sign * 1.95)
    expect(point(mesh, posed, 0).x).toBeCloseTo(-upper.y)
    expect(point(mesh, posed, 0).y).toBeCloseTo(upper.x)
    expect(point(mesh, posed, 4)).toEqual(lower)
    expect(point(mesh, rig, 0, 0).y - upper.y).toBeCloseTo(0.55)
    expect(point(mesh, rig, 4, 0)).toEqual(lower)
    expect(point(mesh, rig, 4, 1).y - lower.y).toBeCloseTo(-0.65)
    expect(point(mesh, rig, 0, 1)).toEqual(upper)
  }
})
