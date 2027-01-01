import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { readMakerHeadRig } from '../../src/scene/makerHead'
import { readControllerArchive } from '../../src/assets/makerController'
import { readPrefabScene, sceneTransfers } from '../../src/scene/unity'
import { memorySource } from '../../src/io/source'
import { headFixture, headMasks, headPose, selection } from '../assets/headFixture'
import { mountMakerHead } from '../../src/scene/makerHeadMount'
import { createMakerPose, type MakerNode } from '../../src/scene/makerPose'

const decoder = readFile('src/assets/generated/blocks.wasm').then(createBlockDecoder)

function pose(): MakerNode[] {
  return headPose().map((n) => ({ ...n, local: Float32Array.from(n.local) }))
}

it('reuses the character bones and replaces the rest pose before evaluating masked axes', async () => {
  const source = memorySource(headFixture())
  const masks = memorySource(headMasks())
  const original = pose()
  let nodes = original
  for (const id of [200, 201, 200] as const) {
    const rig = await readMakerHeadRig(source, masks, selection(id), await decoder)
    const mounted = mountMakerHead(rig, nodes, 1, 0)
    const z = id === 200 ? 0.25 : 0.75
    expect(mounted.root).toBe(64)
    expect(mounted.nodes[64]).toMatchObject({ name: 'ct_head', parent: 1 })
    expect(mounted.nodes).toHaveLength(68)
    expect(mounted.joints.get('joint0')).toBe(61)
    expect(mounted.nodes[2]!.local[2]).toBe(z)
    expect(mounted.nodes[61]!.local[2]).toBe(z)
    expect(mounted.nodes[63]).toBe(original[63])
    expect(mounted.target.rootBone).toBe(0)
    expect(mounted.target.nodes.size).toBe(60)
    expect(mounted.target.nodes.has('hair')).toBe(false)
    const sample = createMakerPose(
      mounted.nodes,
      {
        head: rig.curves,
        body: { bindings: [], tracks: new Map() },
      },
      [],
    )
    const { local } = sample(new Float32Array(96).fill(0.5))
    expect([...local.slice(610, 613)]).toEqual([id === 200 ? 14 : 15, 0, z])
    for (const [i, part] of rig.parts.entries()) {
      const { transform, geometry, expression } = mounted.renderers.get(part.rig.rendererId)!
      expect(transform).toBe(65 + i)
      expect(geometry.bones).toEqual([61 - i, 61])
      expect(geometry.positions).toBe(expression!.positions)
      expect(geometry.inverseBind).toBe(part.mesh.inverseBind)
      expect(geometry.weights).toBe(part.mesh.weights)
      expect(geometry.joints).toBe(part.mesh.joints)
      expect(geometry.uv).toBe(part.mesh.uv[0])
    }
    if (nodes !== original) expect(nodes[61]!.local[2]).toBe(1 - z)
    nodes = mounted.nodes
  }
  expect(original).toEqual(pose())
})

it('limits head assignment to matching paths and refuses partial or ambiguous replacements', async () => {
  const rig = await readMakerHeadRig(
    memorySource(headFixture()),
    memorySource(headMasks()),
    selection(200),
    await decoder,
  )
  const base = pose()
  const mount = (nodes: typeof base) => mountMakerHead(rig, nodes, 1, 0)
  // An unrelated attachment with the same name must not become a target.
  const joint = base[61]!
  const shadow = { ...joint, parent: 62 }
  expect(mount([...base, shadow]).joints.get(joint.name)).toBe(61)
  expect(() => mount([...base.with(61, { ...joint, parent: 1 }), shadow])).toThrow(
    'hierarchy at joint0',
  )
  expect(() => mount([...base, joint])).toThrow('Ambiguous Maker head child')
  expect(() => mount(base.with(1, { ...base[1]!, parent: -1 }))).toThrow('Disconnected')
  expect(() => mountMakerHead(rig, base, 1, 2)).toThrow('anchor or root bone')
  expect(() => mount(base.with(1, { ...base[1]!, parent: 2 }))).toThrow('parent-first')
  const { nodes, root } = mount(base)
  expect(() => mount(nodes.slice(0, -1))).toThrow('hierarchy at skin2')
  expect(() => mount([...nodes, { ...shadow, parent: root }])).toThrow('Unexpected attachment')
  expect(base).toEqual(pose())
})

it('routes two controllers and identically named joints through the selected prefab root', async () => {
  const source = memorySource(headFixture())
  const masks = memorySource(headMasks())
  for (const id of [200, 201] as const) {
    const rig = await readMakerHeadRig(source, masks, selection(id), await decoder)
    const base = BigInt(id) * 1000n
    expect(rig.root.pathId).toBe(base)
    expect(rig.hierarchy.nodes.size).toBe(64)
    expect(rig.joints.size).toBe(59)
    expect(rig.joints.get('joint0')).toBe(base + 101n)
    expect(rig.curves.bindings).toHaveLength(89)
    expect(rig.curves.tracks.size).toBe(id === 200 ? 94 : 95)
    expect(rig.curves.bindings[0]!.keys[9]).toBe(id === 200 ? 3 : 4)
    expect(rig.face.targets.map((t) => t.objectId)).toEqual([base + 1n, base + 2n, base + 3n])
    expect(rig.skeleton.size).toBe(60)
    expect(rig.parts).toHaveLength(3)
    const buffers = sceneTransfers(rig)
    expect(new Set(buffers).size).toBe(buffers.length)
    for (const [i, part] of rig.parts.entries()) {
      if (part.kind !== 'skinned') throw new Error('Expected a skinned head')
      expect(part.rig.bones).toEqual([base + 101n + BigInt(i), base + 101n])
      expect(part.slots).toEqual([0, 1])
      expect(part.rig.shadows).toEqual({ casting: i, receive: i !== 1 })
      expect(part.rig.materials).toMatchObject([
        { fileId: 1, pathId: -9007199254740995n, external: { path: 'archive:/shared/eyes' } },
      ])
      expect(part.mesh.positions).toBe(rig.face.targets[i]!.positions)
      expect(part.mesh.blendShapes).toBe(rig.face.targets[i]!.shapes)
      expect(buffers).toContain(part.mesh.inverseBind.buffer)
      expect(buffers).toContain(part.mesh.blendShapes.indices.buffer)
    }
    expect(rig.parts[0]!.mesh).toBe(rig.parts[2]!.mesh)
  }
})

it('keeps external material links opt-in for prefab readers', async () => {
  const source = memorySource(headFixture())
  await expect(
    readControllerArchive(source, await decoder, (stream, file) =>
      readPrefabScene(stream, file, 200000n),
    ),
  ).rejects.toThrow('Expected a local pointer')
})

it('rejects crossed tracks, controllers, duplicate joints and foreign expression targets', async () => {
  const masks = memorySource(headMasks())
  const decode = await decoder
  for (const [fault, reason] of [
    ['target', 'outside'],
    ['ambiguous', 'one Maker head face controller'],
    ['root', 'head root'],
    ['animation', 'head animation'],
    ['tracks', 'curve layout'],
    ['duplicate', 'Ambiguous Maker head transform'],
    ['missing', 'Missing Maker head transform'],
    ['file', 'Invalid external material reference'],
    ['empty', 'Invalid external material reference'],
    ['foreignBone', 'outside its prefab'],
    ['outsideBone', 'Invalid Maker head skin binding'],
    ['badSlot', 'Missing weighted slot'],
    ['casting', 'Invalid shadow casting mode'],
    ['receive', 'Invalid receive shadows flag'],
  ] as const) {
    const source = memorySource(headFixture(fault))
    await expect(readMakerHeadRig(source, masks, selection(200), decode)).rejects.toThrow(reason)
    expect((await readMakerHeadRig(source, masks, selection(201), decode)).joints.size).toBe(59)
  }
  const source = memorySource(headFixture())
  for (const change of [
    { id: 202 },
    { prefab: selection(201).prefab },
    { shape: selection(201).shape },
  ])
    await expect(
      readMakerHeadRig(source, masks, { ...selection(200), ...change }, decode),
    ).rejects.toThrow('selection')
  await expect(
    readMakerHeadRig(source, masks, selection(200), decode, AbortSignal.abort()),
  ).rejects.toThrow(/abort/i)
})
