import { test, expect } from '@playwright/test'
import { encode } from '@msgpack/msgpack'
import { writeStudio } from '../src/formats/studio/extension'
import { snapshot } from '../src/io/patch'
import { routeScene } from '../tests/fixtures/route'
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
