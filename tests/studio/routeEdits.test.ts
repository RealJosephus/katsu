import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { readStudio } from '../../src/formats/studio'
import {
  readPlugin,
  verifyStudio,
  writeStudio,
  type StudioEdit,
  type StudioRouteEdit,
} from '../../src/formats/studio/extension'
import { readRouteControls } from '../../src/formats/studio/routes'
import { snapshot } from '../../src/io/patch'
import { blobSource } from '../../src/io/source'
import { routeScene } from '../fixtures/route'

async function open(version = '1.0.4.2', color?: string) {
  const file = await routeScene(version, 2, color)
  const source = snapshot(new Blob([Uint8Array.from(file)], { type: 'image/png' }))
  const input = blobSource(source.blob, source.token, source.version)
  const scene = await readStudio(input)
  const route = scene.routeIndex.get(10)!
  return { file, source, scene, route }
}

async function saved(copy: Blob) {
  const input = blobSource(copy)
  const scene = await readStudio(input)
  const controls = await readRouteControls(input, scene.routeIndex.get(10)!)
  return { input, scene, controls }
}

it.each(['1.0.0', '1.0.3', '1.0.4.2'])(
  'patches just the requested point fields in %s',
  async (version) => {
    const { source, file, route } = await open(version)
    const edit = {
      routes: [
        {
          route,
          points: [{ index: 1, key: 102, position: [1 / 3, 2, 3], speed: 3.75, easeType: 7 }],
        },
      ],
    } as const
    const copy = await writeStudio(source, edit)
    const expected = Buffer.from(file)
    const stride = (route.pointData.length - 4) / 2
    const at = route.pointData.offset + 4 + stride
    expected.writeFloatLE(1 / 3, at + 4)
    expected.writeFloatLE(3.75, at + 40)
    expected.writeInt32LE(7, at + 44)
    expect(Buffer.from(await copy.arrayBuffer())).toEqual(expected)
    const { controls } = await saved(copy)
    expect(controls.points[1]).toMatchObject({
      position: [Math.fround(1 / 3), 2, 3],
      speed: 3.75,
      easeType: 7,
      legacyByte: version === '1.0.3' ? 128 : null,
    })
    if (version === '1.0.3') {
      const flags = await writeStudio(source, {
        routes: [{ route, active: false, loop: true, visibleLine: true }],
      })
      expect((await saved(flags)).controls).toMatchObject({
        active: false,
        loop: true,
        visibleLine: true,
      })
      expected[at + 48] = 0
      await expect(verifyStudio(source, new Blob([expected]), edit)).rejects.toThrow('route data')
    }
  },
)

it('moves nested records and plugins intact while changing route names, settings and controls', async () => {
  const extra = '"meta": { "r":8, "a":[0,{"g":"}:,\\\""}] }'
  const color = '{ ' + extra + ', "\\u0072" : 0.30, "b":1.5, "a":5e-1 }'
  const { source, route, file, scene: original } = await open('1.0.4.2', color)
  const name = 'Trail '.repeat(24)
  const edit: StudioEdit = {
    routes: [
      {
        route,
        name,
        active: false,
        loop: true,
        visibleLine: true,
        orient: 1,
        color: [0.3, 0.25, 2, 0.5],
        points: [
          {
            index: 1,
            key: 102,
            connection: 0,
            link: false,
            scale: [2, 3, -4],
            aid: { key: 902, rotation: [0, 0, 45], scale: [1, 1, 1], initialized: false },
          },
          {
            index: 0,
            key: 101,
            rotation: [30, 20, 10],
            connection: 1,
            aid: { key: 901, position: [-1, -2, -3], initialized: true },
          },
        ],
      },
    ],
    folders: [{ key: 903, name: 'Extra' }],
    plugin: { name: 'example', value: encode([1, { value: 3 }]) },
  }
  const copy = await writeStudio(source, edit)
  expect(copy.type).toBe('image/png')
  await verifyStudio(source, copy, edit)
  const { input, scene, controls } = await saved(copy)
  expect(scene.objects.map((o) => [o.kind, o.key, o.parent])).toEqual([
    [4, 10, null],
    [5, 11, 10],
    [3, 903, null],
  ])
  expect(scene.objects[0]!.name).toBe(name)
  const bytes = Buffer.from(await copy.arrayBuffer())
  const child = scene.objects[1]!.range
  const prior = original.objects[1]!.range
  expect(bytes.subarray(child.offset, child.offset + child.length)).toEqual(
    file.subarray(prior.offset, prior.offset + prior.length),
  )
  expect(bytes.includes('{ ' + extra + ', "\\u0072" : 0.30, "b":2, "a":5e-1 ,"g":0.25}')).toBe(true)
  expect(controls).toMatchObject({
    key: 10,
    count: 2,
    active: false,
    loop: true,
    visibleLine: true,
    orient: 1,
    color: [Math.fround(0.3), 0.25, 2, 0.5],
  })
  expect(controls.points[0]).toMatchObject({
    key: 101,
    rotation: [30, 20, 10],
    connection: 1,
    aid: { key: 901, position: [-1, -2, -3], initialized: true },
  })
  expect(controls.points[1]).toMatchObject({
    key: 102,
    connection: 0,
    link: false,
    scale: [2, 3, -4],
    aid: {
      key: 902,
      position: [6, 2, 3],
      rotation: [0, 0, 45],
      scale: [1, 1, 1],
      initialized: false,
    },
  })
  expect(await readPlugin(input, scene, 'example')).toEqual(edit.plugin!.value)
  bytes.writeFloatLE(7, child.offset + 8)
  await expect(verifyStudio(source, new Blob([bytes]), edit)).rejects.toThrow(
    'Unexpected Studio change',
  )
})

it('keeps no-op edits byte-identical and refuses ambiguous color writes', async () => {
  const { source, route, file } = await open('1.0.4.2', '{"g":3,"g":0.2,"other":-0.00}')
  const copy = await writeStudio(source, {
    routes: [{ route, color: route.color, points: [{ index: 1, key: 102, speed: 1.25 }] }],
  })
  expect(Buffer.from(await copy.arrayBuffer())).toEqual(file)
  await expect(writeStudio(source, { routes: [{ route, color: [1, 0, 0, 1] }] })).rejects.toThrow(
    'Ambiguous',
  )
})

it('rejects stale handles, hidden key mismatches, unsupported layouts and invalid scalars', async () => {
  const { source, route } = await open()
  const point = { index: 1, key: 102 }
  const edits: StudioRouteEdit[] = [
    { route: { ...route, key: 11 } },
    { route: { ...route, pointData: { ...route.pointData, offset: 0 } } },
    { route, points: [point, point] },
    { route, points: [{ ...point, index: 0 }] },
    { route, points: [{ ...point, aid: { key: 901, initialized: false } }] },
    { route, points: [{ ...point, connection: 2 }] },
    { route, points: [{ ...point, easeType: 32 }] },
    { route, points: [{ ...point, position: [1, 2, 1e50] }] },
    { route, points: [{ ...point, speed: 0 }] },
    { route, points: [{ ...point, speed: 1e-50 }] },
    { route, orient: 3 },
    { route, color: [NaN, 0, 0, 1] },
  ]
  for (const edit of edits) await expect(writeStudio(source, { routes: [edit] })).rejects.toThrow()
  await expect(writeStudio(source, { routes: [{ route }, { route }] })).rejects.toThrow('duplicate')
  await expect(writeStudio(snapshot(source.blob), { routes: [{ route }] })).rejects.toThrow(
    'Source version',
  )
  const old = await open('1.0.0')
  await expect(
    writeStudio(old.source, { routes: [{ route: old.route, active: false }] }),
  ).rejects.toThrow('no route flags')
  const legacy = await open('1.0.3')
  await expect(
    writeStudio(legacy.source, { routes: [{ route: legacy.route, orient: 0 }] }),
  ).rejects.toThrow('no route orientation')
  await expect(
    writeStudio(legacy.source, {
      routes: [{ route: legacy.route, points: [{ ...point, link: true }] }],
    }),
  ).rejects.toThrow('no route connection')
})
