import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { readKKProfile } from '../../src/assets/kkProfile'
import { memorySource } from '../../src/io/source'
import { readWardrobePrefab } from '../../src/scene/wardrobePrefab'
import { bindMakerWardrobe } from '../../src/scene/wardrobeBinding'
import { controllerFixture, controllerId } from './wardrobeControllerFixture'
import { child, parent } from './rigFixture'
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
