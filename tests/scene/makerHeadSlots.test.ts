import { expect, it } from 'vitest'
import type { MakerMesh } from '../../src/gpu/maker'
import { makerHeadSlots } from '../../src/scene/makerHeadSlots'

function part(name: string, value: number): MakerMesh {
  return {
    name,
    positions: Float32Array.of(0, 0, value),
    normals: Float32Array.of(0, 0, 1),
    uv: Float32Array.of(0, 0),
    weights: Float32Array.of(1, 0, 0, 0),
    joints: new Int32Array(4),
    bones: [0],
    inverseBind: Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
    surfaces: [],
  }
}

function fixture() {
  const sources = new Map([
    [16n, part('cf_O_namida_L', 0)],
    [13n, part('cf_O_canine', 1)],
    [14n, part('o_tang', 2)],
    [15n, part('cf_O_namida_S', 3)],
    [12n, part('cf_O_tooth', 4)],
    [18n, part('cf_O_namida_M', 5)],
    [11n, part('cf_O_face', 6)],
  ])
  const renderers = new Map(
    Array.from(sources, ([id, geometry]) => [
      id,
      { geometry, expression: id === 12n ? undefined : { rendererId: id } },
    ]),
  )
  const face = new Map([[11n, sources.get(11n)!]])
  const mouth = new Map([
    [12n, sources.get(12n)!],
    [14n, sources.get(14n)!],
  ])
  return { renderers, sources, face, mouth }
}

it('keeps morph indices and the tongue aligned after removing inactive parts', () => {
  const { renderers, sources, face, mouth } = fixture()
  for (const [level, id, order] of [
    [0, undefined, [14n, 12n, 11n]],
    [1, 15n, [14n, 15n, 12n, 11n]],
    [2, 18n, [14n, 12n, 18n, 11n]],
    [3, 16n, [16n, 14n, 12n, 11n]],
  ] as const) {
    const slots = makerHeadSlots(renderers, false, level)
    expect(slots.tear).toBe(id)
    expect(slots.tongue).toBe(level === 3 ? 1 : 0)
    expect([...slots.expressions]).toEqual(
      order.flatMap((key, index) => (key === 12n ? [] : [[index, key]])),
    )
    const tears = new Map<bigint, MakerMesh>()
    if (id !== undefined) {
      expect(() => slots.bind(face, mouth)).toThrow('Incomplete')
      tears.set(id, sources.get(id)!)
    }
    const meshes = slots.bind(face, mouth, tears)
    expect(meshes).toEqual(order.map((key) => sources.get(key)))
    expect(meshes[slots.tongue]).toBe(sources.get(14n))
  }
  const slots = makerHeadSlots(renderers, true, 0)
  expect(slots.tongue).toBe(1)
  expect([...slots.expressions]).toEqual([
    [0, 13n],
    [1, 14n],
    [3, 11n],
  ])
  expect(() => slots.bind(face, mouth)).toThrow('Incomplete')
  mouth.set(13n, sources.get(13n)!)
  expect(slots.bind(face, mouth)[0]).toBe(sources.get(13n))
})

it('rejects duplicate, missing and cross-wired renderer bindings', () => {
  const { renderers, sources, face, mouth } = fixture()
  const slots = makerHeadSlots(renderers, false, 1)
  expect(() => slots.bind(face, face, mouth)).toThrow('Duplicate')
  expect(() => slots.bind(face, mouth, new Map([[18n, sources.get(18n)!]]))).toThrow('Mismatched')
  face.set(15n, sources.get(15n)!)
  mouth.set(14n, part('o_tang', 2))
  expect(() => slots.bind(face, mouth)).toThrow('Mismatched')
  for (const level of [-1, 0.5, 4, NaN])
    expect(() => makerHeadSlots(renderers, false, level)).toThrow('tear level')
  const displaced = new Map(renderers)
  displaced.set(12n, renderers.get(14n)!)
  expect(() => makerHeadSlots(displaced, false, 1)).toThrow('Ambiguous')
  renderers.set(15n, { geometry: sources.get(15n)!, expression: undefined })
  expect(() => makerHeadSlots(renderers, false, 1)).toThrow('tear expression')
  renderers.delete(18n)
  expect(() => makerHeadSlots(renderers, false, 2)).toThrow('Incomplete')
})
