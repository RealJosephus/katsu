import { test, expect } from '@playwright/test'
import { encode } from '@msgpack/msgpack'
import { writeStudio } from '../src/formats/studio/extension'
import { snapshot } from '../src/io/patch'
import { folderRouteScene, routeScene } from '../tests/fixtures/route'
import { openRuntime } from './browser'

test('keeps auxiliary reservations through structural history and releases them on file reopen', async ({
  page,
}) => {
  const raw = await routeScene('1.0.4.2', 2)
  const file = await writeStudio(snapshot(new Blob([Uint8Array.from(raw)])), {
    plugin: { name: 'extra', value: encode([1, { preserve: 'opaque' }]) },
  })
  await openRuntime(page)
  const result = await page.evaluate(
    async (bytes) => {
      const { snapshot, Workspace, run, editStudioRoutes, changes } = window.runtime
      const signal = new AbortController().signal
      const source = snapshot(new File([Uint8Array.from(bytes)], 'Controls.png'))
      const { asset } = await run({ kind: 'open', source, name: 'Controls.png' }, signal)
      const workspace = new Workspace()
      workspace.add([asset])
      workspace.duplicate()
      const original = workspace.items[0]!
      async function read() {
        const { source, inspection } = workspace.selected!.asset
        const { animation } = await run({ kind: 'sceneAnimation', source, inspection }, signal)
        const index = animation.routeIndex.get(10)!
        const { controls } = await run({ kind: 'routeControls', source, inspection, index }, signal)
        return controls
      }
      const add = async () => {
        await editStudioRoutes(
          workspace,
          [{ route: await read(), actions: [{ kind: 'append' }] }],
          signal,
        )
        return read()
      }
      workspace.begin('camera/fov')
      workspace.move(34)
      workspace.finish()
      const first = await add()
      await editStudioRoutes(
        workspace,
        [{ route: first, actions: [{ kind: 'remove', point: { index: 2, key: 0, aidKey: 1 } }] }],
        signal,
      )
      const deleted = workspace.selected!
      const second = await read()
      const before = workspace.revision
      let stale = ''
      try {
        await editStudioRoutes(
          workspace,
          [
            {
              route: second,
              actions: [{ kind: 'move', point: { index: 1, key: 102, aidKey: 2 }, before: null }],
            },
          ],
          signal,
        )
      } catch (error) {
        stale = String(error)
      }
      const unchanged = workspace.revision === before && deleted === workspace.selected
      await editStudioRoutes(workspace, [{ route: second, name: 'Shifted route name' }], signal)
      const live = await add()
      const edit = [
        {
          route: live,
          actions: [
            {
              kind: 'insert',
              before: { index: 1, key: 102, aidKey: 902 },
              value: { position: [2, 4, 6], connection: 1, link: true },
            },
            {
              kind: 'move',
              point: { index: 2, key: 0, aidKey: 2 },
              before: { index: 1, key: 102, aidKey: 902 },
            },
          ],
        },
      ] as const
      await editStudioRoutes(workspace, edit, signal)
      const after = workspace.selected!
      const structure = await read()
      workspace.undo()
      workspace.undo()
      workspace.undo()
      const restored = workspace.selected === deleted
      const reserved = workspace.selected!.routeSession?.reserved
      workspace.redo()
      workspace.redo()
      workspace.redo()
      const redone = workspace.selected === after
      const { copy } = await run(
        { kind: 'copy', source: deleted.asset.source, edits: changes(deleted) },
        signal,
      )
      const cold = await run({ kind: 'open', source: snapshot(copy), name: 'Saved.png' }, signal)
      workspace.add([cold.asset])
      const reopened = await add()
      return {
        stale,
        unchanged,
        restored,
        reserved,
        redone,
        active: structure.active,
        keys: structure.points.map((p) => [p.key, p.aid?.key]),
        midpoint: structure.points[1]!.aid?.position,
        fresh: reopened.points.map((p) => [p.key, p.aid?.key]),
        fov: cold.asset.fields.find((f) => f.id === 'camera/fov')!.value,
        isolated: workspace.items[0] === original && original.routeSession === undefined,
        warnings: after.routeSession?.unverifiedPlugins,
      }
    },
    Array.from(new Uint8Array(await file.arrayBuffer())),
  )
  expect(result).toEqual({
    stale: expect.stringContaining('Stale Studio route point'),
    unchanged: true,
    restored: true,
    reserved: [1],
    redone: true,
    active: false,
    keys: [
      [101, 901],
      [3, 4],
      [0, 2],
      [102, 902],
    ],
    midpoint: [-2, -1, -1.5],
    fresh: [
      [101, 901],
      [102, 902],
      [0, 1],
    ],
    fov: 34,
    isolated: true,
    warnings: ['extra'],
  })
})

test('plays a saved point insertion under a moving folder with a shared Timeline path', async ({
  page,
}) => {
  const raw = await folderRouteScene()
  const sceneInfo = `<root duration="2">
    <interpolable owner="Timeline" id="guideObjectPos" guideObjectPath="" objectIndex="0">
      <keyframe time="0" valueX="0" valueY="0" valueZ="0"/>
      <keyframe time="1" valueX="3" valueY="0" valueZ="0"/>
    </interpolable>
    <interpolable owner="Timeline" id="guideObjectRot" guideObjectPath="p_RoutePoint" objectIndex="1">
      <keyframe time="0" valueX="0" valueY="0" valueZ="0" valueW="1"/>
      <keyframe time="1" valueX="0" valueY="1" valueZ="0" valueW="0"/>
    </interpolable>
  </root>`
  const file = await writeStudio(snapshot(new Blob([Uint8Array.from(raw)])), {
    plugin: { name: 'timeline', value: encode([0, { sceneInfo }]) },
  })
  await openRuntime(page)
  const result = await page.evaluate(
    async (bytes) => {
      const { snapshot, Workspace, run, editStudioRoutes, changes } = window.runtime
      const signal = new AbortController().signal
      async function read(file: Blob) {
        const source = snapshot(file)
        const { asset } = await run({ kind: 'open', source, name: 'Nested.png' }, signal)
        const input = { source, inspection: asset.inspection }
        const { animation } = await run({ kind: 'sceneAnimation', ...input }, signal)
        const index = animation.routeIndex.get(10)!
        const { controls } = await run({ kind: 'routeControls', ...input, index }, signal)
        return { asset, animation, controls }
      }
      const original = await read(new Blob([Uint8Array.from(bytes)]))
      const workspace = new Workspace()
      workspace.add([original.asset])
      await editStudioRoutes(
        workspace,
        [
          {
            route: original.controls,
            active: false,
            orient: 0,
            points: [{ index: 0, key: 101, rotation: [0, 0, 0], speed: 12, easeType: 21 }],
            actions: [
              {
                kind: 'insert',
                before: { index: 1, key: 102, aidKey: 902 },
                value: { position: [0, 0, 4] },
              },
            ],
          },
        ],
        signal,
      )
      const saved = workspace.selected!
      const { copy } = await run(
        { kind: 'copy', source: saved.asset.source, edits: changes(saved) },
        signal,
      )
      const { animation, controls } = await read(copy)
      const rig = '/timeline/studioRig.js',
        studio = '/timeline/studio.js',
        playback = '/timeline/studioScenePlayback.js'
      const { studioHierarchy, mountStudioMotion }: typeof import('../src/timeline/studioRig') =
        await import(rig)
      const { studioMotion }: typeof import('../src/timeline/studio') = await import(studio)
      const { studioScenePlayback }: typeof import('../src/timeline/studioScenePlayback') =
        await import(playback)
      const ticks: import('../src/timeline/studioScenePlayback').StudioSceneTick[] = Array.from(
        { length: 27 },
        (_, j) => ({
          time: { numerator: BigInt(j), denominator: 4n },
          unscaledSeconds: 0.25,
          ...([21, 24, 26].includes(j) && { timeline: { seek: j === 24 ? 0 : 1 } }),
        }),
      )
      const bound = studioMotion(animation.tracks, { ...animation, sceneId: 'nested' })
      const sequence = studioScenePlayback(animation, ticks)
      const branches = sequence.routes(new Map([[10, controls]]), bound, (_key, _step, i) =>
        i === 22 ? { command: 'play' } : i === 25 ? { afterUpdate: 'reset' } : undefined,
      )
      const tree = studioHierarchy(
        animation.objects,
        () => ['position', 'rotation'],
        undefined,
        branches,
      )
      const mounted = mountStudioMotion(bound, bound.sceneId, tree.mounts)
      const rows = Array.from(sequence.replay(mounted))
      const child = mounted.channels.get('object/10/route/children')!
      const carrier = mounted.channels.get('object/9')!
      return {
        keys: controls.points.map((p) => p.key),
        issues: [
          ...tree.unavailable,
          ...tree.unmounted,
          ...mounted.unbound,
          ...rows.flatMap((r) => r.frame.issues),
        ],
        shared: animation.sections.some((s) => s.includes('Shared plugin paths')),
        before: rows[21]!.command.value(child.rotation),
        launched: rows[22]!.update.value(child.rotation),
        moved: rows[24]!.command.value(carrier.position),
        previous: rows[24]!.frame.value(child.position),
        running: rows[25]!.update.value(child.position),
        reset: rows[25]!.frame.value(child.position),
        later: rows[26]!.frame.value(child.rotation),
      }
    },
    Array.from(new Uint8Array(await file.arrayBuffer())),
  )
  expect(result).toEqual({
    keys: [101, 0, 102],
    issues: [],
    shared: true,
    before: [0, 0, 0, 1],
    launched: [0, 1, 0, 0],
    moved: [0, 0, 0],
    previous: [0, 0, expect.closeTo(1, 5)],
    running: [3, 0, expect.closeTo(2, 5)],
    reset: [0, 0, 0],
    later: [0, 1, 0, 0],
  })
})
