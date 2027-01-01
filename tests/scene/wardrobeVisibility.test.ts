import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { garmentRegistration } from '../../src/formats/kk/wardrobeGarment'
import { memorySource } from '../../src/io/source'
import type { GarmentTargets } from '../../src/scene/garmentOptions'
import { wardrobeLayer, type WardrobeLayer } from '../../src/scene/wardrobeLayer'
import { mountWardrobe } from '../../src/scene/wardrobeMount'
import { readWardrobePrefab } from '../../src/scene/wardrobePrefab'
import { wardrobeVisibility } from '../../src/scene/wardrobeVisibility'
import { prefabFixture } from '../assets/prefabFixture'
import { child, parent } from '../assets/rigFixture'

const { block } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const source = await readWardrobePrefab(
  memorySource(prefabFixture()),
  'Coat',
  { ordinal: 0, key: 'items/coat.prefab', pathId: 1n },
  block,
)
const host = { firstNode: 4, bodyTop: 0, shirt: 1 }
const clothes = {
  parts: Array.from({ length: 9 }, () => ({ hideOpt: [false, true], sleevesType: 1 })),
  hideBraOpt: [true, false],
  hideShortsOpt: [false, false],
}
const status = (...states: number[]) => ({
  clothesState: Array.from({ length: 9 }, (_, i) => states[i] ?? 0),
  shoesType: 0,
  showAccessory: [true, true],
})
function layer(
  category: number,
  names: string[] = [],
  fields: Record<string, string> = {},
  targets?: GarmentTargets,
) {
  const nodes = new Map(source.hierarchy.nodes)
  const template = nodes.get(child)!
  const children = names.map((_, i) => (i === 0 ? child : BigInt(100 + i)))
  nodes.set(parent, { ...nodes.get(parent)!, children })
  nodes.delete(child)
  names.forEach((name, i) => {
    const id = children[i]!
    nodes.set(id, {
      ...template,
      id,
      name,
      children: [],
      gameObjectId: i === 0 ? template.gameObjectId : BigInt(500 + i),
      activeSelf: true,
    })
  })
  const scene = { ...source, hierarchy: { ...source.hierarchy, nodes } }
  const columns = Object.keys(fields),
    cells = Object.values(fields)
  const mount = mountWardrobe(scene, category, columns, cells, host)
  return wardrobeLayer(scene, mount, garmentRegistration(category, columns, cells), targets)
}
function slots(...layers: (WardrobeLayer | null)[]) {
  return Array.from({ length: 9 }, (_, i) => layers[i] ?? null)
}
function accessory(key: string, hide: string) {
  const move = [
    [0, 0, 0],
    [0, 0, 0],
    [1, 1, 1],
  ] as const
  const mount = mountWardrobe(source, 123, ['Parent', 'HideHair'], [key, hide], {
    ...host,
    accessory: { parentKey: '', addMove: [move, move] },
    references: new Map([
      [15, 1],
      [16, 2],
    ]),
  })
  return wardrobeLayer(source, mount, null)
}
const local = (
  layer: WardrobeLayer,
  frame: ReturnType<WardrobeLayer['evaluate']> | null | undefined,
  name: string,
) => frame!.nodes.get(layer.names.get(name)!)!

it('uses the runtime bottom ID only when the old list has no HideShorts field', () => {
  const meta = (category: number, columns: string[], values: string[]) =>
    garmentRegistration(category, columns, values, 2)
  expect(meta(106, [], []).hideShorts).toBe(true)
  expect(garmentRegistration(106, ['ID'], ['2']).hideShorts).toBe(false)
  expect(meta(106, ['HideShorts'], ['0']).hideShorts).toBe(false)
  expect(meta(106, ['HideShorts', 'HideShorts'], ['0', '1']).hideShorts).toBe(true)
  expect(meta(107, ['Coordinate'], ['2'])).toMatchObject({
    suppressPartner: true,
    doubleBraMask: true,
  })
  expect(meta(107, ['Coordinate', 'MabUV'], ['2', '0']).doubleBraMask).toBe(false)
  expect(meta(105, ['Coordinate'], ['02'])).toMatchObject({ notBot: true, suppressPartner: false })
  for (const value of ['', '-1', '256', '1.5'])
    expect(() => meta(105, ['StateType'], [value])).toThrow('state type')
})

it('applies local layer changes underneath hidden roots and updates masks only on transitions', () => {
  const top = layer(105, ['n_top_a', 'n_top_b', 'n_bot_a', 'n_bot_b'])
  const bottom = layer(106, ['n_bot_a', 'n_bot_b', 'n_top_a', 'n_top_b'], { StateType: '1' })
  const model = wardrobeVisibility(slots(top, bottom))
  expect(model.states.available[1]).toEqual([0, 1, 3])
  const start = model.evaluate(status(), clothes)
  expect(start.channels).toEqual([1, 1])
  const partial = start.update(status(1, 1), clothes)
  expect(local(top, partial.garments[0], 'n_bot_b').activeSelf).toBe(true)
  expect(local(bottom, partial.garments[1], 'n_top_b').activeSelf).toBe(true)
  const bothOff = partial.update(status(2, 2), clothes)
  expect(local(bottom, bothOff.garments[1], 'n_top_b').activeSelf).toBe(false)
  const hidden = bothOff.update(status(3), clothes)
  expect(hidden.channels).toEqual([0, 1])
  expect(hidden.garments[0]!.parts).toEqual([])
  expect(start.update(status(3), clothes).channels).toEqual([0, 0])
  expect(hidden.update(status(3), clothes, true).channels).toEqual([0, 0])
  const absent = hidden.update({ ...status(), visibleAll: false }, clothes)
  expect(local(top, absent.garments[0], 'n_top_a')).toEqual({
    activeSelf: true,
    activeInHierarchy: false,
  })
  expect(absent.update(status(), clothes).garments[0]!.parts).toEqual(start.garments[0]!.parts)
  expect(start.channels).toEqual([1, 1])
})

it('uses bottom activity for shorts, selects pantyhose layers and gates each shoe independently', () => {
  const tights = layer(110, ['n_panst_a', 'n_panst_b'])
  const shorts = layer(108, ['n_bot_a', 'n_bot_b', 'n_bot_c', 'n_top_a'])
  const all = slots(
    null,
    layer(106, [], { HideShorts: '1' }),
    null,
    shorts,
    layer(109),
    tights,
    layer(111),
    layer(112),
    layer(112),
  )
  const model = wardrobeVisibility(all)
  const roots = (values: ReturnType<typeof model.evaluate>) =>
    values.garments.map((v) => v?.root.activeSelf ?? false)
  expect(roots(model.evaluate(status(), clothes))).toEqual([
    false,
    true,
    false,
    false,
    true,
    true,
    true,
    true,
    false,
  ])
  const part = model.evaluate({ ...status(0, 1, 0, 2, 1, 1, 1), shoesType: 1 }, clothes)
  expect(roots(part)).toEqual([false, true, false, true, false, true, false, false, true])
  expect(local(shorts, part.garments[3], 'n_bot_c').activeSelf).toBe(true)
  expect(local(shorts, part.garments[3], 'n_top_a').activeSelf).toBe(true)
  expect(local(tights, part.garments[5], 'n_panst_b').activeSelf).toBe(true)
  expect(part.update(status(0, 0, 0, 0, 0, 2), clothes).garments[5]?.root.activeSelf).toBe(false)
})

it('keeps reference scopes separate and applies options, sleeves and skirt writes in order', () => {
  const id = source.hierarchy.nodes.get(child)!.gameObjectId
  const targets = {
    objOpt01: [id],
    objOpt02: [id],
    objSleeves01: [id],
    objSleeves02: [id],
    objSleeves03: [],
  }
  const top = layer(105, ['n_top_a', 'n_top_a', 'db_skirt'], { Kind: '2' }, targets)
  const inner = layer(210, ['n_top_a', 'db_skirt'])
  const jacket = layer(211, ['n_top_b', 'db_skirt'], { NotBra: '1' })
  const trim = layer(212, ['db_skirt'])
  const bottom = layer(106, ['db_skirt'])
  const model = wardrobeVisibility(slots(top, bottom, layer(107)), [inner, jacket, trim])
  const first = model.evaluate(status(1), clothes)
  expect(top.names.get('n_top_a')).toBe(id)
  expect(local(top, first.garments[0], 'n_top_a').activeSelf).toBe(true)
  expect(local(inner, first.subparts[0], 'n_top_a').activeSelf).toBe(false)
  expect(first.garments[2]?.root.activeSelf).toBe(false)
  expect(local(top, first.garments[0], 'db_skirt').activeSelf).toBe(false)
  expect(local(jacket, first.subparts[1], 'db_skirt').activeSelf).toBe(false)
  expect(local(trim, first.subparts[2], 'db_skirt').activeSelf).toBe(true)
  const next = first.update(status(1, 3), clothes)
  expect(local(inner, next.subparts[0], 'db_skirt').activeSelf).toBe(true)
  expect(next.update(status(3), clothes).subparts[2]?.root.activeInHierarchy).toBe(false)
})

it('binds jacket masks by supplier and first renderer with receiver-specific UVs', () => {
  const top = layer(105, [], { Kind: '2' })
  const inner = layer(210, ['o_inner_b'])
  const coat = layer(211)
  const bra = layer(107, ['o_bra_a'], { MabUV: '1' })
  const { masks } = wardrobeVisibility(slots(top, null, bra), [inner, coat, null])
  expect(masks.bodyMask.supplier).toBe(inner)
  expect(masks.braMask.supplier).toBe(inner)
  expect(masks.braMask.receiver).toBe(bra)
  expect(masks.braMask.scaleOffset).toEqual([1, 2, 0, -1])
  const first = source.parts.find((p) => p.rig.transformId === child)
  expect(first).toBeDefined()
  expect(masks.braMask.renderers).toEqual([first, null])
  expect(masks.innerMask.supplier).toBe(coat)
  expect(masks.innerMask.receiver).toBe(inner)
  expect(masks.innerMask.renderers).toEqual([null, first])
  expect(masks.innerMask.scaleOffset).toEqual([1, 1, 0, 0])
  const image = {
    srgb: true,
    width: 1,
    height: 1,
    format: 'rgba8' as const,
    pixels: Uint8Array.of(1, 2, 3, 4),
    repeat: true,
    anisotropy: 2,
  }
  const map = masks.braMask.map(image, 'forced')
  expect(map.image).toBe(image)
  expect(map).toMatchObject({ scaleOffset: [1, 2, 0, -1], colorSpace: 'srgb', maxAnisotropy: 8 })
})

it('selects only the sailor shirt or ordinary top for body and bra masks', () => {
  const sailor = layer(105, [], { Kind: '1' })
  const shirt = layer(200)
  const { masks } = wardrobeVisibility(slots(sailor), [shirt, layer(201), layer(202)])
  expect(masks.braMask.supplier).toBe(shirt)
  expect(masks.bodyMask.supplier).toBe(shirt)
  expect(masks.innerMask.supplier).toBeNull()
  const top = layer(105)
  const ordinary = wardrobeVisibility(slots(top))
  expect(ordinary.masks.braMask.supplier).toBe(top)
  expect(ordinary.masks.bodyMask.supplier).toBe(top)
  expect(ordinary.masks.braMask.renderers).toEqual([null, null])
})

it('gates head attachments, visible hair blockers and body visibility independently', () => {
  const model = wardrobeVisibility(slots(), undefined, [
    accessory('a_n_mouth', '2'),
    accessory('a_n_neck', '0'),
  ])
  const first = model.evaluate(status(), clothes)
  expect(first.hair).toBe(false)
  expect(first.head).toBe(true)
  const head = first.update({ ...status(), visibleHeadAlways: false }, clothes)
  expect(head.accessories.map((a) => a?.root.activeSelf)).toEqual([false, true])
  expect(head.update({ ...status(), showAccessory: [false, true] }, clothes).hair).toBe(true)
  const body = head.update({ ...status(), visibleBodyAlways: false }, clothes)
  expect(body.accessories.map((a) => a?.root.activeSelf)).toEqual([false, false])
  expect(body.hair).toBe(false)
  expect(() => model.evaluate({ ...status(), showAccessory: [] }, clothes)).toThrow('flags')
  expect(() => model.evaluate({ ...status(), shoesType: 2 }, clothes)).toThrow('shoe')
  expect(() => wardrobeVisibility(slots(layer(107)))).toThrow('slot')
  expect(() => wardrobeVisibility(slots(layer(105)), [layer(200), null, null])).toThrow('subpart')
})
