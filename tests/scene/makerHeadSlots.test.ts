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
  for (const [level, id] of [undefined, 15n, 18n, 16n].entries()) {
    const slots = makerHeadSlots(renderers, false, level)
    expect(slots.tear).toBe(id)
    expect(slots.tongue).toBe(0)
    expect([...slots.expressions]).toEqual([
      [0, 14n],
      [2, 11n],
    ])
    const meshes = slots.bind(face, mouth)
    expect(meshes.map((m) => m.name)).toEqual(['o_tang', 'cf_O_tooth', 'cf_O_face'])
    expect(meshes[0]).toBe(sources.get(14n))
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
  const { renderers, face, mouth } = fixture()
  const slots = makerHeadSlots(renderers, false, 1)
  expect(() => slots.bind(face, face, mouth)).toThrow('Duplicate')
  mouth.set(14n, part('o_tang', 2))
  expect(() => slots.bind(face, mouth)).toThrow('Mismatched')
  for (const level of [-1, 0.5, 4, NaN])
    expect(() => makerHeadSlots(renderers, false, level)).toThrow('tear level')
  const displaced = new Map(renderers)
  displaced.set(12n, renderers.get(14n)!)
  expect(() => makerHeadSlots(displaced, false, 1)).toThrow('Ambiguous')
  renderers.delete(18n)
  expect(() => makerHeadSlots(renderers, false, 1)).toThrow('Incomplete')
})
