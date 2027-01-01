import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { accessoryParent, accessoryReferences } from '../../src/formats/kk/wardrobeParent'
import { memorySource } from '../../src/io/source'
import { assignWardrobeWeights, createMakerBoneList } from '../../src/scene/wardrobeBones'
import { mountWardrobe } from '../../src/scene/wardrobeMount'
import { readWardrobePrefab } from '../../src/scene/wardrobePrefab'
import { prefabFixture } from './prefabFixture'
import { child, parent } from './rigFixture'

const { block } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const coat = { ordinal: 0, key: 'items/coat.prefab', pathId: 1n }
const scene = await readWardrobePrefab(memorySource(prefabFixture()), 'Coat', coat, block)
const references = accessoryReferences(
  new Map([
    ['a_n_neck', 0],
    ['cf_s_head', 1],
  ]),
  new Map([
    ['a_n_mouth', 2],
    ['a_n_nose', 3],
  ]),
)
const host = { firstNode: 4, bodyTop: 1, references }
const addMove = [
  [
    [100, -200, 50],
    [0, 90, 0],
    [1, 2, -1],
  ],
  [
    [0, 0, 100],
    [0, 0, 0],
    [3, 1, 1],
  ],
] as const
const identity = Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
const base = [identity, identity, identity, identity]
const columns = ['Parent', 'HideHair']
const config = (parentKey: string) => ({ ...host, accessory: { parentKey, addMove } })

function movingPrefab() {
  const nodes = new Map(scene.hierarchy.nodes)
  const root = nodes.get(parent)!
  nodes.set(parent, { ...root, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] })
  const first = nodes.get(child)!
  nodes.set(child, { ...first, name: 'N_move', children: [97n] })
  nodes.set(97n, { ...first, id: 97n, name: 'N_move2', parent: child, children: [98n] })
  nodes.set(98n, { ...first, id: 98n, name: 'N_move', parent: 97n })
  return { ...scene, hierarchy: { ...scene.hierarchy, nodes } }
}

it('resolves parent and head membership using their respective enum values', () => {
  expect([...references]).toEqual([
    [0, 1],
    [14, 3],
    [15, 2],
    [16, 0],
  ])
  expect(accessoryParent('a_n_mouth')).toEqual({ reference: 15, partsOfHead: true })
  expect(accessoryParent('  +015  ')).toEqual({ reference: 15, partsOfHead: false })
  expect(accessoryParent('  a_n_earrings_L  ')).toEqual({ reference: 12, partsOfHead: true })
  expect(accessoryParent('a_n_hand_R, a_n_mouth')).toEqual({ reference: 47, partsOfHead: false })
  expect(accessoryParent('none')).toEqual({ reference: null, partsOfHead: false })
  expect(() => accessoryParent('a_n_Mouth')).toThrow('parent')
  expect(() => accessoryParent('2147483648')).toThrow('number')
})

it('mounts a new accessory from the registration or the explicit coordinate key', () => {
  const mount = (registered: string, key: string) =>
    mountWardrobe(scene, 121, columns, [registered, '0'], config(key))
  expect(mount('a_n_neck', '')).toMatchObject({
    parent: 0,
    accessory: { status: 'attached', key: 'a_n_neck', partsOfHead: false },
  })
  expect(mount('a_n_neck', 'a_n_mouth')).toMatchObject({
    parent: 2,
    accessory: { status: 'attached', partsOfHead: true },
  })
  expect(mount('0', 'a_n_mouth')).toMatchObject({
    parent: null,
    accessory: { status: 'locked', partsOfHead: true },
  })
  expect(mount('0', 'none')).toMatchObject({ parent: null, accessory: { status: 'detached' } })
  expect(mount('null', 'none').parent).toBeNull()
  expect(mount('null', 'a_n_nose').parent).toBe(3)
  expect(mount('null', 'a_n_back')).toMatchObject({ parent: 1, accessory: { status: 'missing' } })
  expect(mount('a_n_neck', 'a_n_back')).toMatchObject({
    parent: null,
    accessory: { status: 'missing' },
  })
  expect(mount('a_n_neck', '0').parent).toBe(1)
  expect(() => mount('null', '')).toThrow('parent')
})

it('replaces only the first two named controls and follows a moving parent without editing the file', () => {
  const input = movingPrefab()
  const snapshot = structuredClone(input.hierarchy)
  const m = mountWardrobe(input, 123, columns, ['a_n_neck', '0'], config(''))
  expect(m.moves).toEqual([child, 97n])
  const { world, source } = m.pose(base)
  expect(world[m.root]).toBe(source.get(parent))
  expect([...source.get(child)!.slice(12, 15)]).toEqual([1, -2, 0.5])
  const next = source.get(97n)!
  expect(next[12]).toBeCloseTo(0, 6)
  expect(next[14]).toBeCloseTo(0.5, 6)
  expect(next[2]).toBeCloseTo(-3, 6)
  expect(m.nodes[3]!.local.slice(0, 3)).toEqual(
    Float32Array.from(input.hierarchy.nodes.get(98n)!.position),
  )
  const moved = m.pose([identity.with(12, 4), ...base.slice(1)])
  expect(moved.source.get(97n)![12]).toBeCloseTo(4, 6)
  expect(next[12]).toBeCloseTo(0, 6)
  const hidden = mountWardrobe(
    input,
    122,
    [...columns, 'HideHair'],
    ['a_n_neck', '0', ' +1 '],
    config(''),
  )
  expect(hidden.pose(base).source.get(97n)).toEqual(identity)
  expect(input.hierarchy).toEqual(snapshot)
  expect(() => m.pose(base.slice(1))).toThrow('pose size')
})

it('mounts a subpart under its own top and keeps separately implanted branches in the pose', () => {
  const body = createMakerBoneList(
    [
      { name: 'body', parent: -1 },
      { name: 'Main', parent: 0 },
    ],
    'body',
    0,
    1,
  )
  const bound = assignWardrobeWeights(
    scene,
    body,
    [{ pathId: 10n, trfSrc: child, trfDst: parent }],
    host.firstNode,
  )
  const top = mountWardrobe(scene, 105, [], [], host, bound)
  expect(top.parent).toBe(1)
  expect(top.indices.get(child)).toBe(bound.implants.indices.get(child))
  expect(top.nodes).toHaveLength(2)
  const posed = top.pose(base)
  expect(posed.source.get(child)).toEqual(bound.implants.extend(base)[host.firstNode])
  for (const category of [200, 202, 210, 212]) {
    const sub = mountWardrobe(scene, category, [], [], {
      ...host,
      shirt: top.root,
      firstNode: posed.world.length,
    })
    expect(sub.nodes[0]!.parent).toBe(top.root)
    expect(sub.indices.get(child)).not.toBe(top.indices.get(child))
    expect(sub.pose(posed.world).source.size).toBe(2)
  }
  expect(() => mountWardrobe(scene, 200, [], [], host)).toThrow('top')
  expect(() => mountWardrobe(scene, 111, [], [], { ...host, bodyTop: 4 })).toThrow('index')
})
