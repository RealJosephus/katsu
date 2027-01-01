import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { readKKProfile } from '../../src/assets/kkProfile'
import { memorySource } from '../../src/io/source'
import { readWardrobePrefab } from '../../src/scene/wardrobePrefab'
import { bindMakerWardrobe } from '../../src/scene/wardrobeBinding'
import { createMakerBoneList } from '../../src/scene/wardrobeBones'
import { controllerFixture, controllerId } from './wardrobeControllerFixture'
import { child, parent, renderer, second } from './rigFixture'
const { block } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const coat = { ordinal: 0, key: 'items/coat.prefab', pathId: 1n }
const read = (...specs: Parameters<typeof controllerFixture>) =>
  readWardrobePrefab(memorySource(controllerFixture(...specs)), 'Coat', coat, block)
const plugin = 'com.rclcircuit.bepinex.modboneimplantor'
async function profile(version = '1.1.2', count = 1) {
  const entry = {
    GUID: plugin,
    Name: 'Mod Bone Implantor',
    Version: version,
    Path: 'BepInEx/plugins/ModBoneImplantor.dll',
  }
  return readKKProfile('Koikatu', [
    {
      path: 'BepInEx/Koikatu_PluginList.json',
      file: new File([JSON.stringify([entry])], 'Koikatu_PluginList.json'),
    },
    ...Array.from({ length: count }, () => ({
      path: entry.Path,
      file: new File(['unread'], 'ModBoneImplantor.dll'),
    })),
  ])
}

it('binds a line by renderer identity with its own points, width, gradient and material slots', async () => {
  const scene = await read({ layout: 'outline', line: true })
  expect(scene.parts).toHaveLength(3)
  expect(scene.lines).toHaveLength(1)
  const component = bindMakerWardrobe(scene).components[0]
  if (component?.kind !== 'accessory') throw new Error('Expected accessory')
  expect(component.renderers.rendNormal[0]).toBe(scene.lines[0])
  expect(scene.lines[0]).toMatchObject({
    kind: 'line',
    enabled: true,
    rig: { rendererId: 120n, gameObjectId: 1n, transformId: parent, materials: [null, 21n] },
    positions: [
      [0, 0, 1],
      [1, -1, 2],
    ],
    worldSpace: false,
    loop: true,
    widthMultiplier: 0.5,
    widthCurve: { keys: [{ time: 0, value: 1, inSlope: 0.25, outSlope: 2 }] },
    gradient: { mode: 1, colors: 2, alphas: 3 },
    cornerVertices: 1,
    capVertices: 2,
    alignment: 0,
    textureMode: 3,
  })
  expect(scene.lines[0]!.gradient.stops[1]).toEqual({
    rgba: [1, 0.5, -1, 1],
    colorTime: 3,
    alphaTime: 40003,
  })
  for (const line of ['owner', 'material', 'gradient'] as const)
    await expect(read({ layout: 'outline', line })).rejects.toThrow('LineRenderer ' + line)
})

it('keeps script positions across profiles and separates the saved schema from the loaded fields', async () => {
  const scene = await read(
    { layout: 'options' },
    { layout: 'implant' },
    { layout: 'accessory' },
    { layout: 'outline' },
    { layout: 'other' },
  )
  const plain = bindMakerWardrobe(scene)
  expect(plain.components.map((c) => c?.kind ?? null)).toEqual([
    'clothes',
    null,
    'accessory',
    'accessory',
    null,
  ])
  expect(plain.issues).toMatchObject([
    { index: 1, reason: 'missing' },
    { index: 4, reason: 'opaque' },
  ])
  expect(plain.components[0]?.fields).not.toHaveProperty('useOpt01')
  expect(plain.components[0]?.fields).toMatchObject({
    rendNormal03: null,
    objSleeves02: null,
    exRendEmblem01: null,
  })
  expect(plain.components[2]?.fields).toMatchObject({ noOutline: false })
  expect(plain.components[3]?.fields).toMatchObject({ noOutline: true })
  expect(scene.behaviours[0]?.controller).toHaveProperty('fields.useOpt02', true)
  expect(scene.behaviours[2]?.controller).not.toHaveProperty('fields.noOutline')
  const mod = bindMakerWardrobe(scene, await profile())
  expect(mod.components[1]).toMatchObject({
    kind: 'implant',
    fields: { trfSrc: parent, trfDst: child },
  })
  expect(mod.components[1]?.source).toBe(scene.behaviours[1])
  expect(plain.components[1]).toBeNull()
  for (const [version, count, reason] of [
    ['1.1.1', 1, 'version'],
    ['1.1.2', 0, 'missing'],
    ['1.1.2', 2, 'ambiguous'],
  ] as const) {
    const copy = bindMakerWardrobe(scene, await profile(version, count))
    expect(copy.components[1]).toBeNull()
    expect(copy.issues[0]).toMatchObject({ index: 1, reason })
  }
})

it('implants by Transform identity, preserves local axes and keeps swaps out of the base pose', async () => {
  const scene = await read({ layout: 'implant', implantSource: child, target: parent, enabled: 0 })
  const body = createMakerBoneList(
    [
      { name: 'Main', parent: -1 },
      { name: 'Trim', parent: 0 },
    ],
    'body',
    0,
    0,
  )
  const base = [
    Float64Array.of(0, -2, 0, 0, 3, 0, 0, 0, 0, 0, 1, 0, 7, 0, 1, 1),
    new Float64Array(16),
  ]
  const { assignWeights } = bindMakerWardrobe(scene, await profile())
  const { implants, assigned, retained } = assignWeights(body)
  expect([...implants.indices]).toEqual([[child, 2]])
  expect(implants.nodes[0]).toMatchObject({ name: 'Trim', parent: 0 })
  expect(implants.issues).toEqual([])
  expect([...implants.renderers]).toEqual([renderer, second])
  expect(assigned.get(renderer)?.skin().bones).toEqual([2, 0])
  expect(assigned.get(second)?.skin().bones).toEqual([0, 2])
  expect(retained).toEqual(scene.parts)
  const one = implants.extend(base)
  expect(Array.from(one[2]!.slice(12))).toEqual([19, 2, 1, 1])
  const next = assignWeights(body, one.length)
  expect(next.assigned.get(renderer)?.bones).toEqual([3, 0])
  expect(next.implants.extend(one)).toHaveLength(4)
  expect(() => next.implants.extend(base)).toThrow('pose size')
  expect(() => assignWeights(body, 1)).toThrow('index')
  expect(() => implants.extend([new Float64Array(15), base[1]!])).toThrow('parent')
  expect(() => implants.extend([new Float64Array(16).fill(Infinity), base[1]!])).toThrow('parent')
  base[0]![12] = 0
  expect(implants.extend(base)[2]![12]).toBe(12)
  expect(one[2]![12]).toBe(19)
  expect(base).toHaveLength(2)
  expect(body.nodes.get('Trim')).toBe(1)
  expect(scene.hierarchy.nodes.get(child)?.parent).toBe(parent)
  const plain = bindMakerWardrobe(scene).assignWeights(body)
  expect(plain.assigned.size).toBe(1)
  expect(plain.assigned.get(renderer)?.bones).toEqual([1, 0])
  expect(plain.implants.nodes).toEqual([])
})

it('reports invalid moves independently and ignores processes on inactive children', async () => {
  const scene = await read(
    { layout: 'implant', implantSource: 0n },
    { layout: 'implant', target: parent },
    { layout: 'implant' },
    { layout: 'implant', implantSource: child, target: parent },
  )
  const body = createMakerBoneList([{ name: 'Main', parent: -1 }], 'body', 0, 0)
  const selected = await profile()
  const { implants, assigned } = bindMakerWardrobe(scene, selected).assignWeights(body)
  expect(implants.issues).toEqual([
    { pathId: controllerId, reason: 'invalid' },
    { pathId: controllerId - 1n, reason: 'invalid' },
    { pathId: controllerId - 2n, reason: 'missing' },
  ])
  expect(assigned.get(renderer)?.skin().bones).toEqual([1, 0])
  const inactive = bindMakerWardrobe(
    {
      ...scene,
      behaviours: [{ ...scene.behaviours[3]!, transformId: child, gameObjectId: 2n }],
    },
    selected,
  ).assignWeights(body)
  expect(inactive.implants.indices.size).toBe(0)
  expect(inactive.assigned.size).toBe(1)
  expect(inactive.assigned.get(renderer)?.missing).toEqual([0])
})

it('retains inactive descendants and honors explicit nested moves in the same prefab', async () => {
  const body = createMakerBoneList(
    [
      { name: 'Main', parent: -1 },
      { name: 'Trim', parent: 0 },
    ],
    'body',
    0,
    0,
  )
  const selected = await profile()
  const root = { layout: 'implant' } as const
  const nested = { layout: 'implant', implantSource: child, target: parent } as const
  for (const [specs, childParent] of [
    [[root], 2],
    [[root, nested], 0],
    [[nested, root], 0],
  ] as const) {
    const scene = await read(...specs)
    const { implants, assigned } = bindMakerWardrobe(scene, selected).assignWeights(body)
    expect(implants.nodes.map((n) => n.parent)).toEqual([1, childParent])
    expect(assigned.get(renderer)?.bones).toEqual([3, 2])
    expect(assigned.get(second)?.bones).toEqual([2, 3])
  }
})

it('keeps moves outside detached branches even if the hook finds no live skin', async () => {
  const scene = await read({ layout: 'implant', implantSource: child, target: parent })
  const nodes = new Map(scene.hierarchy.nodes)
  nodes.set(child, { ...nodes.get(child)!, name: 'cf_j_root' })
  const input = { ...scene, hierarchy: { ...scene.hierarchy, nodes } }
  const body = createMakerBoneList([{ name: 'Main', parent: -1 }], 'body', 0, 0)
  const selected = await profile()
  expect(bindMakerWardrobe(input).assignWeights(body).detached).toBe(child)
  const active = bindMakerWardrobe(input, selected).assignWeights(body)
  expect(active.detached).toBeNull()
  expect(active.removed.size).toBe(0)
  const rigid = scene.parts.filter((p) => p.kind === 'rigid')
  const empty = bindMakerWardrobe({ ...input, parts: rigid }, selected).assignWeights(body)
  expect(empty.implants.nodes).toEqual(active.implants.nodes)
  expect(empty.implants.renderers.size).toBe(0)
  expect(empty.retained).toEqual(rigid)
  expect(empty.detached).toBeNull()
})

it('falls back to name lookup for inactive skins when no active renderer owns the move', async () => {
  const scene = await read({ layout: 'implant', implantSource: child, target: parent })
  const skin = scene.parts[0]!
  if (skin.kind !== 'skinned') throw new Error('Expected skin')
  const nodes = new Map(scene.hierarchy.nodes)
  const root = nodes.get(parent)!
  const branch = 3n
  nodes.set(parent, { ...root, children: [...root.children, branch] })
  nodes.set(branch, { ...nodes.get(child)!, name: 'Hidden', id: branch, gameObjectId: 3n })
  const part = { ...skin, rig: { ...skin.rig, transformId: branch, gameObjectId: 3n } }
  const binding = bindMakerWardrobe(
    { ...scene, hierarchy: { ...scene.hierarchy, nodes }, parts: [part] },
    await profile(),
  )
  const body = createMakerBoneList(
    [
      { name: 'Main', parent: -1 },
      { name: 'Trim', parent: 0 },
    ],
    'body',
    0,
    0,
  )
  const { assigned, implants } = binding.assignWeights(body)
  expect(implants.indices.get(child)).toBe(2)
  expect(implants.renderers.size).toBe(0)
  expect(assigned.get(renderer)?.bones).toEqual([1, 0])
})

it('binds original slots without dropping nulls, shared references or inactive parts', async () => {
  const scene = await read({ layout: 'sleeves' }, { layout: 'hair' }, { layout: 'accessory' })
  const { components } = bindMakerWardrobe(scene)
  const [top, hair, extra] = components
  if (top?.kind !== 'clothes' || hair?.kind !== 'hair' || extra?.kind !== 'accessory')
    throw new Error('controllers')
  expect(top.source.pathId).toBe(controllerId)
  const refs = top.renderers.rendNormal01
  expect(refs).toHaveLength(4)
  expect(refs[0]).toBe(scene.parts[0])
  expect(refs[1]).toBeNull()
  expect(refs[2]).toBe(scene.parts[2])
  expect(refs[3]).toBe(refs[0])
  expect(top.renderers.rendEmblem01).toBe(refs[2])
  expect(top.renderers.rendEmblem02).toBeNull()
  expect(top.renderers.exRendEmblem01?.[0]).toBe(refs[0])
  expect(hair.renderers.rendHair[0]).toBe(refs[0])
  expect(extra.renderers.rendNormal[0]).toBe(refs[2])
  expect(extra.renderers.rendAlpha[0]).toBe(refs[0])
  expect(refs[2]?.rig.materials).toEqual([null, 21n])
})
