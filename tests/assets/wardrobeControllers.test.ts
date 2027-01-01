import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { memorySource } from '../../src/io/source'
import { readWardrobePrefab } from '../../src/scene/wardrobePrefab'
import { controllerFixture, controllerId } from './wardrobeControllerFixture'
import { child, parent, renderer, second } from './rigFixture'

const { block } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const coat = { ordinal: 0, key: 'items/coat.prefab', pathId: 1n }
const read = (...specs: Parameters<typeof controllerFixture>) =>
  readWardrobePrefab(memorySource(controllerFixture(...specs)), 'Coat', coat, block)

it('binds ordered local scripts to exact renderer and option slots across both clothes layouts', async () => {
  const { behaviours, hierarchy } = await read(
    { layout: 'options', enabled: 0 },
    { layout: 'sleeves' },
  )
  expect(hierarchy.nodes.get(parent)?.components[3]).toBeNull()
  expect(behaviours).toHaveLength(2)
  expect(behaviours[0]).toMatchObject({
    pathId: controllerId,
    slot: 4,
    gameObjectId: 1n,
    transformId: parent,
    enabled: false,
    script: {
      kind: 'local',
      pathId: -controllerId,
      className: 'ChaClothesComponent',
      namespace: '',
      assembly: 'Assembly-CSharp.dll',
    },
    controller: {
      kind: 'clothes',
      layout: 'options',
      fields: {
        rendNormal01: [renderer, null, 23n, renderer],
        rendNormal02: [second],
        rendAlpha01: [second],
        rendAlpha02: [],
        rendAccessory: null,
        rendEmblem01: 23n,
        rendEmblem02: null,
        defMainColor01: [0.25, 0.5, -1, 1],
        useColorN01: true,
        useColorN02: false,
        useColorA03: true,
        objOpt01: [2n, null],
        objOpt02: [1n, 2n],
        useOpt01: false,
        useOpt02: true,
      },
    },
  })
  expect(behaviours[0]?.controller).not.toHaveProperty('fields.objSleeves01')
  expect(behaviours[1]).toMatchObject({
    pathId: controllerId - 1n,
    slot: 5,
    enabled: true,
    controller: {
      kind: 'clothes',
      layout: 'sleeves',
      fields: {
        rendNormal03: [23n],
        exRendEmblem02: [renderer],
        objSleeves01: [1n],
        objSleeves03: [1n, 2n],
      },
    },
  })
  expect(behaviours[1]?.controller).not.toHaveProperty('fields.useOpt01')
})

it('preserves both accessory schemas, hair length controls and optional implant links', async () => {
  const { behaviours } = await read(
    { layout: 'accessory' },
    { layout: 'outline' },
    { layout: 'hair' },
    { layout: 'implant' },
  )
  expect(behaviours.map((b) => b.controller)).toMatchObject([
    {
      kind: 'accessory',
      fields: {
        rendNormal: [23n, second],
        rendAlpha: [renderer],
        rendHair: [],
        useColor01: true,
        useColor02: false,
        defColor04: [0.25, 0.5, -1, 1],
      },
    },
    { kind: 'accessory', fields: { noOutline: true } },
    {
      kind: 'hair',
      fields: {
        trfLength: [child],
        baseLength: [0.125],
        lengthRate: -0.25,
        acsDefColor: [[0.25, 0.5, -1, 1]],
      },
    },
    { kind: 'implant', fields: { trfSrc: parent, trfDst: child } },
  ])
  expect(behaviours[0]?.controller).not.toHaveProperty('fields.noOutline')
})

it('keeps unknown, unresolved and unsupported scripts in place without granting controller semantics', async () => {
  const { behaviours } = await read(
    { layout: 'options', assembly: 'Other.dll' },
    { layout: 'outline', namespace: 'Other' },
    { layout: 'other' },
    { layout: 'options', script: 0n },
    { layout: 'options', script: 321n },
    { layout: 'sleeves', malformed: 'extra' },
  )
  expect(behaviours.map((b) => [b.slot, b.controller.kind])).toEqual([
    [4, 'opaque'],
    [5, 'opaque'],
    [6, 'opaque'],
    [7, 'unresolved'],
    [8, 'unresolved'],
    [9, 'unsupported'],
  ])
  expect(behaviours[3]?.script).toMatchObject({ kind: 'null', pathId: 0n })
  expect(behaviours[4]?.script).toMatchObject({ kind: 'missing', pathId: 321n })
})

it('rejects spoofed owners, types, targets and malformed values, even in disabled controllers', async () => {
  for (const [spec, error] of [
    [{ owner: 2n }, /owner/],
    [{ script: 23n }, /MonoScript/],
    [{ table: 123n }, /script table/],
    [{ target: 21n }, /rendNormal01/],
    [{ target: 9999n }, /rendNormal01/],
    [{ option: 71n }, /objOpt01/],
    [{ enabled: 2 }, /flag/],
    [{ malformed: 'flag' }, /flag/],
    [{ malformed: 'color' }, /finite/],
    [{ malformed: 'vector' }, /rendAlpha02/],
    [{ malformed: 'duplicate' }, /Duplicate/],
  ] as const)
    await expect(read({ layout: 'options', enabled: 0, ...spec })).rejects.toThrow(error)
  await expect(read({ layout: 'implant', target: 72n })).rejects.toThrow('trfDst')
  const other = await readWardrobePrefab(
    memorySource(controllerFixture({ layout: 'options', target: 555n })),
    'Empty',
    { ordinal: 0, key: 'items/empty.prefab', pathId: 71n },
    block,
  )
  expect(other.behaviours).toEqual([])
})
