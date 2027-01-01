import { expect, test } from '@playwright/test'
import { faceArchives, faceCard } from '../tests/fixtures/facePreset'
import { openRuntime } from './browser'

test('stages a head-specific reset through the worker and keeps unrelated edits in history', async ({
  page,
}) => {
  await openRuntime(page)
  const { list, archive } = faceArchives(200)
  const data = { card: [...faceCard(200, false)], list: [...list], archive: [...archive] }
  const result = await page.evaluate(async (data) => {
    const path = '/web/legacy/maker.js'
    const { prepareMakerFaceReset }: typeof import('../src/web/legacy/maker') = await import(path)
    const { Workspace, currentValue, fieldIndex, openFiles, run, snapshot, changes } =
      window.runtime
    const w = new Workspace()
    const { signal } = new AbortController()
    const file = (name: string, bytes: number[]) => new File([Uint8Array.from(bytes)], name)
    const list = file('50.unity3d', data.list)
    const archive = file('face_preset_50.unity3d', data.archive)
    const prepare = (abort = signal) => prepareMakerFaceReset(w, list, archive, abort)
    await openFiles(w, [file('First.png', data.card), file('Other.png', data.card)], signal)
    const original = w.selected!
    const state = (item = w.selected!) => {
      const fields = fieldIndex(item.asset)
      return ['f0', 'face.hlUpY', 'face.foregroundEyes', 'body.drawAddLine', 'b0'].map((key) =>
        currentValue(item, fields.get(key)!),
      )
    }
    w.commitFields([
      { field: 'body.drawAddLine', value: 0 },
      { field: 'f0', value: 0.875 },
      { field: 'b0', value: 0.25 },
      { field: 'face.foregroundEyes', value: 2 },
    ])
    const errors: string[] = []
    const stale = await prepare()
    w.select(w.items[1]!.id)
    try {
      stale.commit()
    } catch (e) {
      errors.push(String(e))
    }
    const other = state()
    w.select(original.id)
    const controller = new AbortController()
    const cancelled = await prepare(controller.signal)
    controller.abort()
    try {
      cancelled.commit()
    } catch (e) {
      errors.push(String(e))
    }
    const pending = await prepare()
    const prior = state()
    const writes = pending.writes.map((e) => e.field)
    const staged = state(pending.selection.selected)
    pending.commit()
    const published = pending.selection.selected === w.selected
    const reset = state()
    const revision = w.revision
    const repeated = await prepare()
    repeated.commit()
    const same = w.revision === revision
    w.undo()
    const undone = state()
    w.redo()
    const redone = state()
    w.commitFields([{ field: 'f0', value: 0.75 }])
    const edited = await prepare()
    edited.commit()
    const restored = state()
    const current = w.selected!
    const { copy } = await run(
      { kind: 'copy', source: current.asset.source, edits: changes(current) },
      signal,
    )
    const { asset } = await run({ kind: 'open', name: 'Saved.png', source: snapshot(copy) }, signal)
    w.add([asset])
    return {
      head: pending.head,
      errors,
      prior,
      other,
      writes,
      published,
      staged,
      reset,
      same,
      undone,
      redone,
      restored,
      reopened: state(),
      changed: [pending.changed, repeated.changed, edited.changed],
    }
  }, data)
  expect(result.head).toBe(200)
  expect(result.errors).toEqual([
    expect.stringContaining('character changed'),
    expect.stringContaining('AbortError'),
  ])
  expect(result.changed).toEqual([true, false, true])
  expect(result.other).toEqual([0.625, 0.25, 0, 1, 0.5])
  expect(result.writes).toEqual(['body.drawAddLine', 'b0'])
  expect(result.prior).toEqual([0.875, 0.25, 2, 0, 0.25])
  expect(result.reset).toEqual([0.125, 0.5, 1, 0, 0.25])
  expect(result.staged).toEqual(result.reset)
  expect(result.published).toBe(true)
  expect(result.same).toBe(true)
  expect(result.undone).toEqual(result.prior)
  expect(result.redone).toEqual(result.reset)
  expect(result.restored).toEqual(result.reset)
  expect(result.reopened).toEqual(result.reset)
})
