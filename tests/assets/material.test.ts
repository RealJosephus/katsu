import { expect, it } from 'vitest'
import { readMaterialSet } from '../../src/assets/material'
import { readSerializedFile } from '../../src/assets/serialized'
import { memorySource } from '../../src/io/source'
import { installMaterial, paintId } from './materialFixture'
import { assembleScene, sceneRecords } from './sceneFixture'

async function open(options: Parameters<typeof installMaterial>[1] = {}) {
  const scene = sceneRecords()
  installMaterial(scene, options)
  const source = memorySource(assembleScene(scene).file)
  const file = await readSerializedFile(source)
  return { source, file, read: () => readMaterialSet(source, file, [21n, null, 21n]) }
}

it('reads ordered properties once and distinguishes missing, null and local texture references', async () => {
  const { source, file } = await open()
  const reads = new Set<number>()
  const { materials, shaders } = await readMaterialSet(
    {
      ...source,
      read(offset, length, signal) {
        expect(reads.has(offset)).toBe(false)
        reads.add(offset)
        return source.read(offset, length, signal)
      },
    },
    file,
    [null, 21n, 21n],
  )
  expect(reads).toEqual(new Set([21n, 48n].map((id) => file.objects.get(id)!.range.offset)))
  expect(materials.size).toBe(1)
  expect(shaders.size).toBe(1)
  const m = materials.get(21n)!
  expect(m).toMatchObject({
    name: 'Weave',
    shader: { kind: 'local', pathId: 48n },
    keywords: 'A B',
    instancing: true,
    doubleSidedGI: false,
    lightmapFlags: 4,
    customQueue: -1,
    queue: 3040,
    tags: [{ name: 'RenderType', value: 'Fabric' }],
    disabledPasses: ['ShadowCaster'],
    textures: [
      {
        name: '_Cloth',
        property: 0,
        value: {
          texture: { pathId: paintId, kind: 'local', classId: 28 },
          scaleOffset: [-1, 2, 0.5, -0.25],
        },
      },
      {
        name: '_Unassigned',
        property: 'undeclared',
        value: { texture: { pathId: 0n, kind: 'null' } },
      },
      {
        name: '_Missing',
        property: 'undeclared',
        value: { texture: { pathId: 999n, kind: 'missing' } },
      },
    ],
    floats: [
      { name: '_Width', property: 2, value: 2 },
      { name: '_Old', property: 'undeclared', value: 5 },
      { name: '_Old', property: 'undeclared', value: 7 },
      { name: '_Tint', property: 'incompatible', value: 8 },
      { name: '_Twice', property: 'ambiguous', value: 9 },
    ],
    colors: [{ name: '_Tint', property: 1, value: [0.5, 2, -1, 1] }],
  })
  const s = shaders.get(48n)!
  expect(s).toMatchObject({
    name: 'Example/Fabric',
    fallback: 'Example/Basic',
    subShaders: [{ lod: 150, tags: [{ name: 'QUEUE', value: 'Transparent+40' }] }],
  })
  expect(s.properties[0]).toEqual({
    name: '_Cloth',
    description: 'Label',
    attributes: ['Extra'],
    type: 4,
    flags: 2,
    defaults: [1, 0.5, 0, 1],
    defaultTexture: 'white',
    dimension: 2,
  })
})

it('preserves unknown shaders without binding saved values to unrelated declarations', async () => {
  for (const id of [0n, 888n]) {
    const { materials, shaders } = await (await open({ shader: id })).read()
    expect(shaders.size).toBe(0)
    const m = materials.get(21n)!
    expect(m.queue).toBeNull()
    expect(m.shader.kind).toBe(id === 0n ? 'null' : 'missing')
    expect(m.colors[0]?.property).toBe('unresolved')
  }
})

it('respects custom queues and declines ambiguous or invalid subshader defaults', async () => {
  for (const [queues, queue, expected] of [
    [['', 'Geometry'], -1, 2000],
    [['AlphaTest', 'Geometry'], -1, null],
    [['Transparent-15'], -1, 2985],
    [['Geometry+9999'], -1, null],
    [['Unrecognized'], -1, null],
    [['AlphaTest', 'Geometry'], 2505, 2505],
  ] as const) {
    const { materials } = await (await open({ queues: [...queues], queue })).read()
    expect(materials.get(21n)!.queue).toBe(expected)
  }
})

it('rejects projected field aliases, wrong classes and malformed material values', async () => {
  for (const [fault, error] of [
    ['default', /field name/],
    ['name', /field name/],
    ['shape', /Incomplete shader defaults/],
    ['conflict', /Conflicting/],
    ['flag', /flag/],
    ['nan', /Non-finite/],
  ] as const)
    await expect((await open({ fault })).read()).rejects.toThrow(error)
  await expect((await open({ shader: 21n })).read()).rejects.toThrow('Wrong Shader')
  await expect((await open({ texture: 48n })).read()).rejects.toThrow('Wrong Texture')
  const { source, file } = await open()
  await expect(readMaterialSet(source, file, [paintId])).rejects.toThrow('class 21')
  await expect(readMaterialSet(source, file, Array(65537).fill(null))).rejects.toThrow('Too many')
  await expect(readMaterialSet({ ...source, version: 'changed' }, file, [])).rejects.toThrow(
    'version',
  )
  await expect(readMaterialSet(source, file, [21n], AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
})
