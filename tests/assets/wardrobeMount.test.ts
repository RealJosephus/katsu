import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { accessoryParent, accessoryReferences } from '../../src/formats/kk/wardrobeParent'
import { indexSkin } from '../../src/gpu/skinInput'
import { memorySource } from '../../src/io/source'
import { assignWardrobeWeights, createMakerBoneList } from '../../src/scene/wardrobeBones'
import { wardrobeLocalBounds, wardrobeWorldBounds } from '../../src/scene/wardrobeBounds'
import { localWardrobeGeometry } from '../../src/scene/wardrobeGeometry'
import { mountWardrobe } from '../../src/scene/wardrobeMount'
import { readWardrobePrefab } from '../../src/scene/wardrobePrefab'
import { prefabFixture } from './prefabFixture'
import { child, parent, renderer } from './rigFixture'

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

it('distinguishes a missing parent column from an explicitly empty cell', () => {
  expect(mountWardrobe(scene, 121, [], [], config('a_n_mouth'))).toMatchObject({
    parent: null,
    accessory: { status: 'locked', partsOfHead: true },
  })
  expect(mountWardrobe(scene, 121, ['Parent'], [''], config('a_n_mouth')).parent).toBe(2)
})

it('keeps the movement offsets for nonzero hair flags other than one', () => {
  for (const flag of ['2', '-1', '', 'bad', '2147483648']) {
    const mounted = mountWardrobe(movingPrefab(), 121, columns, ['a_n_neck', flag], config(''))
    expect(mounted.accessory).toMatchObject({ hideHair: true, resetMovement: false })
    expect(mounted.nodes[mounted.indices.get(child)! - host.firstNode]!.local[0]).toBe(1)
  }
  const missing = mountWardrobe(scene, 121, ['Parent'], ['a_n_neck'], config(''))
  expect(missing.accessory).toMatchObject({ hideHair: false, resetMovement: false })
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
  expect(top.skin(renderer).bones).toEqual(bound.assigned.get(renderer)!.bones)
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

it('binds local skins and rigid meshes by instance with independent palettes and bounds', () => {
  const first = mountWardrobe(scene, 121, columns, ['a_n_neck', '0'], config(''))
  const second = mountWardrobe(scene, 121, columns, ['a_n_neck', '0'], {
    ...config(''),
    firstNode: 6,
  })
  const skinned = first.skin(renderer)
  expect(first.skin(renderer)).toBe(skinned)
  expect(skinned.bones).toEqual([5, 4])
  expect(skinned.basis?.normals).toBe('linear')
  expect(skinned.culling).toBeUndefined()
  expect(second.skin(renderer).bones).toEqual([7, 6])
  const rigid = first.skin(23n)
  expect(rigid.bones).toEqual([5])
  expect(rigid.basis?.normals).toBe('inverse-transpose')
  expect(indexSkin(rigid).slots).toEqual([0])
  expect(rigid.weights).toEqual(Float32Array.from(rigid.weights, (_, i) => Number(i % 4 === 0)))
  expect(rigid.inverseBind).toEqual(Float32Array.from(identity))
  const part = scene.parts.find((p) => p.rig.rendererId === 23n)!
  expect(rigid.culling).toEqual({
    root: 5,
    assigned: part.mesh.bounds,
    updateWhenOffscreen: false,
    joints: null,
  })
  expect(wardrobeLocalBounds(rigid.culling!, base, [0, 0, 0, 1])).toBe(part.mesh.bounds)
  expect(() => first.skin(123456n)).toThrow('renderer')
  expect(() => localWardrobeGeometry(part, new Map())).toThrow('Transform')
})

it('uses the saved accessory box only for a fixed local skin', () => {
  const part = scene.parts.find((p) => p.rig.rendererId === renderer)!
  if (part.kind !== 'skinned') throw new Error('Expected skin')
  const indices = new Map([
    [child, 0],
    [parent, 1],
  ])
  const box = { center: [2, 3, 4], extent: [1, 1, 1] } as const
  const savedBounds = { box, reason: null, dirty: false, updateWhenOffscreen: false }
  const rig = { ...part.rig, rootBone: child, savedBounds }
  const fixed = localWardrobeGeometry({ ...part, rig }, indices)
  const pose = [identity.with(12, 10), identity]
  expect(wardrobeWorldBounds(fixed.culling!, pose)).toEqual({
    center: [12, 3, 4],
    extent: box.extent,
  })
  const live = localWardrobeGeometry(
    { ...part, rig: { ...rig, savedBounds: { ...savedBounds, updateWhenOffscreen: true } } },
    indices,
  )
  expect(live.culling?.joints?.length).toBeGreaterThan(0)
  expect(live.culling?.assigned).toBeUndefined()
  expect(() => localWardrobeGeometry(part, new Map([[parent, 1]]))).toThrow('Missing weighted')
  const invalid = {
    ...savedBounds,
    box: null,
    reason: 'nan' as const,
    bits: Array(6).fill(0x7fc00000),
  }
  expect(() =>
    localWardrobeGeometry({ ...part, rig: { ...rig, savedBounds: invalid } }, indices),
  ).toThrow('bounds')
})
