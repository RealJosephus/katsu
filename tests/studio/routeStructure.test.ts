import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { readStudio } from '../../src/formats/studio'
import {
  readPlugin,
  routePointRef,
  stageStudio,
  verifyStudio,
  writeStudio,
  type StudioEdit,
  type StudioRouteAction,
} from '../../src/formats/studio/extension'
import { readRouteControls } from '../../src/formats/studio/routes'
import { snapshot } from '../../src/io/patch'
import { blobSource } from '../../src/io/source'
import { routeScene } from '../fixtures/route'

async function open(blob: Blob) {
  const source = snapshot(blob)
  const input = blobSource(blob, source.token, source.version)
  const scene = await readStudio(input)
  const route = scene.routeIndex.get(10)!
  const { points } = await readRouteControls(input, route)
  return { source, input, scene, route, points, refs: points.map(routePointRef) }
}

async function setup(count = 4, version = '1.0.4.2') {
  const file = await routeScene(version, count)
  return open(new Blob([Uint8Array.from(file)]))
}

it.each(['1.0.0', '1.0.3', '1.0.4.2'])(
  'reorders and inserts paired controls without altering surviving records in %s',
  async (version) => {
    const { source, input, points, refs, route } = await setup(4, version)
    const modern = version === '1.0.4.2'
    const edit: StudioEdit = {
      routes: [
        {
          route,
          name: 'New route name',
          actions: [
            { kind: 'remove', point: refs[2]! },
            {
              kind: 'insert',
              before: refs[1]!,
              value: { position: [-0, 4, 0.5], ...(modern && { connection: 1, link: true }) },
            },
            { kind: 'move', point: refs[3]!, before: refs[1]! },
            { kind: 'append' },
          ],
        },
      ],
      folders: [{ key: 2000, name: 'Extra' }],
      plugin: { name: 'example', value: encode([3, { extra: 'unchanged' }]) },
    }
    const copy = await writeStudio(source, edit)
    await verifyStudio(source, copy, edit)
    const out = await open(copy)
    expect(out.scene.objects.map((o) => o.key)).toEqual([10, 11, 2000])
    expect(out.scene.objects[0]!.name).toBe('New route name')
    expect(out.scene.nextKey).toBe(2001)
    expect(out.route.active).toBe(false)
    expect(out.points.map((p) => p.key)).toEqual([101, modern ? 0 : 4, 104, 102, modern ? 2 : 6])
    expect(out.points[1]).toMatchObject({
      position: [-0, 4, 0.5],
      speed: 2,
      easeType: 21,
      legacyByte: version === '1.0.3' ? 0 : null,
      aid: modern ? { key: 1, initialized: true, position: [-1, -1, 1.25] } : null,
      link: modern,
    })
    expect(out.points[4]).toMatchObject({
      position: points[1]!.position,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      aid: modern ? { key: 3, initialized: false, position: [1, 1, 1] } : null,
    })
    for (const [oldIndex, newIndex] of [
      [0, 0],
      [1, 3],
      [3, 2],
    ] as const) {
      const a = points[oldIndex]!.range
      const b = out.points[newIndex]!.range
      expect(await input.read(a.offset, a.length)).toEqual(await out.input.read(b.offset, b.length))
    }
    expect(await readPlugin(out.input, out.scene, 'example')).toEqual(edit.plugin!.value)
    const tampered = Buffer.from(await copy.arrayBuffer())
    tampered.writeInt32LE(103, out.points[2]!.range.offset)
    await expect(verifyStudio(source, new Blob([tampered]), edit)).rejects.toThrow('route data')
  },
)

it('materializes a missing start on first append and honors disabled start translation', async () => {
  for (const count of [0, 1]) {
    const { source, route } = await setup(count)
    const copy = await writeStudio(source, { routes: [{ route, actions: [{ kind: 'append' }] }] })
    const after = await open(copy)
    expect(after.points).toHaveLength(2)
    expect(after.points[0]).toMatchObject(
      count ? { key: 101, position: [-1, 2, 3] } : { key: 0, aid: { key: 1 } },
    )
    expect(after.points[1]).toMatchObject({
      key: count ? 0 : 2,
      position: [0, 0, 0],
      aid: { key: count ? 1 : 3 },
    })
  }
})

it('reuses the released point key but holds the deleted aid key until cold open', async () => {
  const base = await setup(1)
  const first = await open(
    await writeStudio(base.source, {
      routes: [{ route: base.route, actions: [{ kind: 'append' }] }],
    }),
  )
  const removed = await stageStudio(first.source, {
    routes: [{ route: first.route, actions: [{ kind: 'remove', point: first.refs[1]! }] }],
  })
  expect(removed.session!.reserved).toEqual([1])
  const next = await open(removed.copy)
  const edit: StudioEdit = { routes: [{ route: next.route, actions: [{ kind: 'append' }] }] }
  const live = await open(
    await writeStudio(next.source, { ...edit, routeSession: removed.session! }),
  )
  const cold = await open(await writeStudio(next.source, edit))
  expect(live.points[1]).toMatchObject({ key: 0, aid: { key: 2 } })
  expect(cold.points[1]).toMatchObject({ key: 0, aid: { key: 1 } })
  await expect(
    writeStudio(first.source, {
      routeSession: removed.session!,
      routes: [{ route: first.route, actions: [{ kind: 'append' }] }],
    }),
  ).rejects.toThrow('duplicate')
})

it('holds a retired high key across folder-only edits and refreshes the surviving plugin list', async () => {
  const { source, route, refs } = await setup(2)
  const removed = await stageStudio(source, {
    routes: [{ route, actions: [{ kind: 'remove', point: refs[1]! }] }],
    plugin: { name: 'first', value: encode([0, {}]) },
  })
  expect(removed.session).toMatchObject({ reserved: [902], unverifiedPlugins: ['first'] })
  const scene = await open(removed.copy)
  expect(scene.scene.nextKey).toBe(902)
  const folders = [{ key: 902, name: 'New folder' }]
  await expect(
    stageStudio(scene.source, { folders, routeSession: removed.session! }),
  ).rejects.toThrow('duplicate')
  const cold = await stageStudio(scene.source, { folders })
  expect((await open(cold.copy)).scene.objects.at(-1)?.key).toBe(902)
  const added = await stageStudio(scene.source, {
    routeSession: removed.session!,
    folders: [{ key: 903, name: 'Valid folder' }],
  })
  expect(added.session).toEqual(removed.session)
  const next = await stageStudio(snapshot(added.copy), {
    routeSession: added.session!,
    plugin: { name: 'second', value: encode([1, {}]) },
  })
  expect(next.session).toMatchObject({ reserved: [902], unverifiedPlugins: ['first', 'second'] })
  const deleted = await stageStudio(snapshot(next.copy), {
    routeSession: next.session!,
    plugin: { name: 'first', previous: encode([0, {}]), value: null },
  })
  expect(deleted.session).toMatchObject({ reserved: [902], unverifiedPlugins: ['second'] })
})

it('never confuses a recycled key with a referenced row and rejects stale or destructive commands', async () => {
  const base = await setup(1)
  const { source, route, refs } = await open(
    await writeStudio(base.source, {
      routes: [{ route: base.route, actions: [{ kind: 'append' }] }],
    }),
  )
  const first = refs[0]!,
    point = refs[1]!
  const invalid: StudioRouteAction[][] = [
    [{ kind: 'remove', point: first }],
    [{ kind: 'move', point: first, before: null }],
    [{ kind: 'insert', before: first }],
    [{ kind: 'move', point, before: first }],
    [{ kind: 'remove', point: { ...point, aidKey: 2 } }],
    [{ kind: 'move', point: { ...point, key: 2 }, before: null }],
    [{ kind: 'remove', point }, { kind: 'append' }, { kind: 'remove', point }],
    [{ kind: 'append', value: { position: [1, 2, Infinity] } }],
    [{ kind: 'insert', before: point, value: { aid: { rotation: [-1, 0, 1e-50] } } }],
  ]
  for (const actions of invalid)
    await expect(writeStudio(source, { routes: [{ route, actions }] })).rejects.toThrow()
  await expect(
    writeStudio(source, {
      routes: [{ route, points: [{ ...point, speed: 5 }], actions: [{ kind: 'remove', point }] }],
    }),
  ).rejects.toThrow('edit and remove')
  await expect(
    writeStudio(base.source, { routes: [{ route, actions: [{ kind: 'append' }] }] }),
  ).rejects.toThrow('version')
  const corrupt = Buffer.from(await source.blob.arrayBuffer())
  corrupt.writeInt32LE(11, route.pointData.offset + 4 + 52)
  const bad = await open(new Blob([corrupt]))
  await expect(
    writeStudio(bad.source, { routes: [{ route: bad.route, actions: [{ kind: 'append' }] }] }),
  ).rejects.toThrow('duplicate Studio control key 11')
})

it('uses original ordinals for combined field writes and freezes intent before reading', async () => {
  const { source, route, refs } = await setup()
  const point = refs[1]!
  const actions: StudioRouteAction[] = [{ kind: 'move', point, before: null }, { kind: 'append' }]
  const saving = writeStudio(source, {
    routes: [
      {
        route,
        actions,
        points: [{ ...point, position: [1, 2, 3], aid: { key: 902, position: [7, 8, 9] } }],
      },
    ],
  })
  actions.length = 0
  const out = await open(await saving)
  expect(out.points.map((p) => p.key)).toEqual([101, 103, 104, 102, 0])
  expect(out.points[3]!.aid?.position).toEqual([7, 8, 9])
  expect(out.points[4]!.position).toEqual([1, 2, 3])
  expect(out.route.active).toBe(true)
  expect(
    await writeStudio(source, {
      routes: [{ route, actions: [{ kind: 'move', point, before: refs[2]! }] }],
    }),
  ).toBe(source.blob)
})

it('applies the optional native limit only to additions', async () => {
  const { source, route } = await setup(10)
  const actions: StudioRouteAction[] = [{ kind: 'append' }, { kind: 'append' }]
  const limited = await open(
    await writeStudio(source, { routes: [{ route, actions: actions.slice(0, 1) }] }),
  )
  expect(limited.route.count).toBe(11)
  await expect(writeStudio(source, { routes: [{ route, actions }] })).rejects.toThrow('limit')
  const extended = await open(
    await writeStudio(source, { routes: [{ route, actions, limitPoints: false }] }),
  )
  expect(extended.route.count).toBe(12)
  const ids = extended.points.flatMap((p) => [p.key, p.aid!.key])
  expect(new Set(ids).size).toBe(24)
})
