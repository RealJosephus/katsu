import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { indexSkin } from '../../src/gpu/skinInput'
import { memorySource } from '../../src/io/source'
import { bindMakerWardrobe } from '../../src/scene/wardrobeBinding'
import { createMakerBoneList } from '../../src/scene/wardrobeBones'
import { readWardrobePrefab } from '../../src/scene/wardrobePrefab'
import { prefabFixture } from './prefabFixture'
import { child, parent, renderer } from './rigFixture'

const { block } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const coat = { ordinal: 0, key: 'items/coat.prefab', pathId: 1n }
const read = () => readWardrobePrefab(memorySource(prefabFixture()), 'Coat', coat, block)
const target = [
  { parent: -1, name: 'Character' },
  { parent: 0, name: 'Root' },
  { parent: 1, name: 'Main' },
  { parent: 1, name: 'Trim' },
  { parent: 2, name: 'Trim' },
  { parent: 0, name: 'Trim' },
]

it('captures first names in Transform traversal order before later attachments', () => {
  const all = createMakerBoneList(target, 'body', 1, 0)
  expect([...all.nodes]).toEqual([
    ['Root', 1],
    ['Main', 2],
    ['Trim', 4],
  ])
  const earlier = createMakerBoneList(target, 'head', 1, 0, new Set([1, 2, 3]))
  expect(earlier.nodes.get('Trim')).toBe(3)
  expect(earlier.nodes.has('Character')).toBe(false)
  expect(() => createMakerBoneList(target, 'body', 1, null, new Set([1, 4]))).toThrow(
    'Disconnected',
  )
  expect(() => createMakerBoneList(target, 'body', 1, 6)).toThrow('root')
  expect(() => createMakerBoneList([{ parent: 0, name: 'Self' }], 'head', 0, null)).toThrow(
    'parent-first',
  )
})

it('remaps the first skin per object, preserving source slots and inactive renderers', async () => {
  const scene = await read()
  const { assignWeights } = bindMakerWardrobe(scene)
  const result = assignWeights(createMakerBoneList(target, 'body', 1, 0))
  expect([...result.assigned.keys()]).toEqual([renderer])
  expect(result.retained).toEqual(scene.parts)
  expect(result.detached).toBeNull()
  const entry = result.assigned.get(renderer)!
  expect(entry).toMatchObject({ bones: [4, 2], rootBone: 0, missing: [] })
  expect(entry.part.rig.bones).toEqual([child, parent])
  const skin = entry.skin()
  expect(skin.inverseBind).toBe(entry.part.mesh.inverseBind)
  expect(skin.bones).toEqual([4, 2])
  expect(indexSkin(skin).vertexCount).toBe(5)
  const incomplete = assignWeights(createMakerBoneList(target, 'head', 1, 0, new Set([1, 2])))
  const unbound = incomplete.assigned.get(renderer)!
  expect(unbound).toMatchObject({ bones: [-1, 2], missing: [0] })
  expect(() => unbound.skin()).toThrow('renderer 901, slot 0')
  expect(entry.bones).toEqual([4, 2])
})

it('detaches the imported branch after name lookup and preserves named roots for cloth', async () => {
  const scene = await read()
  const nodes = new Map(scene.hierarchy.nodes)
  const top = nodes.get(parent)!
  const cloth = { ...top.components[0]!, classId: 183 }
  nodes.set(parent, { ...top, components: [...top.components, cloth] })
  nodes.set(child, { ...nodes.get(child)!, name: 'cf_j_root' })
  const { assignWeights } = bindMakerWardrobe({
    ...scene,
    hierarchy: { ...scene.hierarchy, nodes },
  })
  const assembly = [...target, { parent: 1, name: 'cf_j_root' }]
  const result = assignWeights(createMakerBoneList(assembly, 'body', 1, 0))
  expect(result.detached).toBe(child)
  expect([...result.removed]).toEqual([child])
  expect(result.retained.map((p) => p.kind)).toEqual(['skinned', 'skinned'])
  expect(result.assigned.get(renderer)).toMatchObject({ bones: [6, 2], rootBone: 2 })
  expect(assignWeights(createMakerBoneList(assembly, 'head', 1, null)).detached).toBeNull()
})
