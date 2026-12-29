import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { sampleMixed, samplePackages } from '../tests/fixtures/mixed'
import { openRuntime } from './browser'

test('reassigns an actor, repairs its missing pose and reopens the Studio copy', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120000)
  const original = Buffer.from(await (await sampleMixed()).arrayBuffer())
  const packages = samplePackages().map(({ token, entries }) => ({
    token,
    json: JSON.stringify(entries),
  }))
  let bytes = original
  const pose = 'poses/hold.json'
  const targets = (slot: number) => [
    slot === 0 ? 'actor-2/work/left-ik/position' : 'actor-2/work/left-effector/position',
    'actor-2/bone/wrist/position',
    'actor-2/gaze/eyes/direction',
    'actor-1/root/base/position',
  ]
  for (const [initial, selected] of [
    [0, 1],
    [1, 0],
  ] as const) {
    const page = await browser.newPage({ baseURL: baseURL! })
    await openRuntime(page)
    const next = page.waitForEvent('download')
    const result = await page.evaluate(
      async ({ data, packages, selected, pose }) => {
        const {
          Workspace,
          run,
          snapshot,
          changes,
          currentValue,
          verifySource,
          download,
          copyName,
        } = window.runtime
        const assetsUrl = '/assets/index.js'
        const bindingsUrl = '/formats/studio/bindings.js'
        const { AssetIndex }: typeof import('../src/assets') = await import(assetsUrl)
        const { resolveCast }: typeof import('../src/formats/studio/bindings') = await import(
          bindingsUrl
        )
        const file = new File([Uint8Array.from(data)], 'Cast.png', { type: 'image/png' })
        const signal = new AbortController().signal
        const { asset } = await run(
          { kind: 'open', source: snapshot(file), name: file.name },
          signal,
        )
        const cast = asset.cast!
        const workspace = new Workspace()
        workspace.add([asset])
        const originalId = workspace.selected!.id
        const index = new AssetIndex()
        const files = new Map(
          packages.map(({ token, json }) => [
            token,
            new File([json], token.split('/').at(-1)!, { type: 'application/json' }),
          ]),
        )
        async function link(token: string, source: File) {
          const entry = cast.sources.find((s) => s.token === token)!
          await verifySource(entry, source, signal)
          index.upsert(entry)
        }
        for (const token of files.keys()) await link(token, files.get(token)!)
        function inspect() {
          const item = workspace.selected!
          const data = item.asset.cast!
          const assignments = data.actors.map((actor) => {
            const field = item.asset.fields.find((f) => f.id === 'binding/' + actor.id)!
            return Number(currentValue(item, field))
          })
          const { actors, bindings, diagnostics } = resolveCast(data, index, assignments)
          return {
            assignments,
            actors: actors.map((a) => [a.node, a.name, a.asset.name]),
            targets: bindings.map((b) => b.target),
            bound: bindings.filter((b) => b.status === 'bound').length,
            missing: bindings
              .filter((b) => b.status === 'unbound')
              .map((b) => [b.track.id, b.message]),
            issues: diagnostics.map((d) => [d.status, d.reference.path, d.owners]),
          }
        }
        function assign(slot: number) {
          workspace.begin('binding/actor-2')
          workspace.move(slot)
          workspace.finish()
          return inspect()
        }
        const before = inspect()
        const changed = assign(selected)
        const incomplete = assign(2)
        workspace.undo()
        const restored = inspect()
        index.remove(pose)
        const detached = inspect()
        workspace.duplicate()
        const distinct = workspace.selected!.id !== originalId
        const duplicate = inspect()
        workspace.select(originalId)
        const reselected = inspect()
        const valid = files.get(pose)!
        const corrupt = new Uint8Array(await valid.arrayBuffer())
        corrupt[0] = 0
        const bad = new File([corrupt], valid.name, { type: valid.type })
        const truncated = new File([valid.slice(1)], valid.name, { type: valid.type })
        const sizeError = await link(pose, truncated).then(
          () => null,
          (e: Error) => e.message,
        )
        const digestError = await link(pose, bad).then(
          () => null,
          (e: Error) => e.message,
        )
        const rejected = inspect()
        await link(pose, valid)
        const repaired = inspect()
        const item = workspace.selected!
        const edits = changes(item)
        const { copy } = await run({ kind: 'copy', source: item.asset.source, edits }, signal)
        download(copy, copyName(item.asset.name, item.asset.format))
        return {
          offset: cast.offset,
          before,
          changed,
          incomplete,
          restored,
          detached,
          distinct,
          duplicate,
          reselected,
          sizeError,
          digestError,
          rejected,
          repaired,
          edits,
        }
      },
      { data: Array.from(bytes), packages, selected, pose },
    )
    const saved = await next
    expect(saved.suggestedFilename()).toBe('Cast.copy.png')
    const bound = (slot: number) => ({
      assignments: [0, slot],
      actors: [
        [12, 'Rowan', 'Rowan'],
        [13, 'Rowan', slot === 0 ? 'Rowan' : 'Sage'],
      ],
      targets: targets(slot),
      bound: 4,
      missing: [],
      issues: [],
    })
    expect(result.before).toEqual(bound(initial))
    expect(result.changed).toEqual(bound(selected))
    expect(result.incomplete).toEqual({
      assignments: [0, 2],
      actors: [
        [12, 'Rowan', 'Rowan'],
        [13, 'Rowan', 'Ash'],
      ],
      targets: [null, ...targets(selected).slice(1)],
      bound: 3,
      missing: [['reach', 'Missing work target: left/hand']],
      issues: [],
    })
    expect(result.restored).toEqual(result.changed)
    expect(result.detached).toEqual({
      ...bound(selected),
      targets: [null, ...targets(selected).slice(1)],
      bound: 3,
      missing: [['reach', 'Missing pose asset: ' + pose]],
      issues: [['missing', pose, ['actor-2']]],
    })
    expect(result.distinct).toBe(true)
    expect(result.duplicate).toEqual(result.detached)
    expect(result.reselected).toEqual(result.detached)
    expect(result.sizeError).toBe('Size mismatch for ' + pose)
    expect(result.digestError).toBe('SHA-256 mismatch for ' + pose)
    expect(result.rejected).toEqual(result.detached)
    expect(result.repaired).toEqual(result.changed)
    expect(result.edits).toEqual([{ field: 'binding/actor-2', value: selected }])
    const expected = Buffer.from(bytes)
    expect(expected.readUInt32LE(result.offset)).toBe(0)
    expect(expected.readUInt32LE(result.offset + 4)).toBe(initial)
    expected.writeUInt32LE(selected, result.offset + 4)
    bytes = await readFile(await saved.path())
    expect(bytes).toEqual(expected)
    await page.close()
  }
  expect(bytes).toEqual(original)
})
