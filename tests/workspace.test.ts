import { it, expect } from 'vitest'
import { Workspace, currentValue, changes, type Asset } from '../src/document/workspace'
import { snapshot } from '../src/io/patch'
import { memorySource } from '../src/io/source'
import { sampleMotion } from './fixtures/vmd'
import { readMotion } from '../src/formats/vmd'

async function motion(): Promise<Asset> {
  const bytes = sampleMotion()
  const { version, fields } = await readMotion(memorySource(bytes))
  return {
    format: 'vmd',
    name: 'Shot',
    version,
    fields,
    sections: [],
    source: snapshot(new Blob([bytes])),
  }
}

it('prepares an independent replacement and publishes exactly the validated instance once', async () => {
  const w = new Workspace()
  const original = await motion()
  const next = await motion()
  w.add([original])
  const before = w.selected
  const intent = w.capture()
  const field = next.fields[0]!
  const edits = [{ field: field.id, value: 31 }]
  const seen: unknown[] = []
  w.subscribe(() => seen.push(w.selected))
  expect(() => w.prepareReplacement(next, intent, [...edits, ...edits])).toThrow('duplicate')
  expect(() => w.prepareReplacement(next, intent, [{ field: field.id, value: -1 }])).toThrow(
    'unsigned',
  )
  const a = w.prepareReplacement(next, intent, edits)
  edits[0]!.value = 33
  const b = w.prepareReplacement(next, intent, edits)
  expect(currentValue(a.selected, field)).toBe(31)
  expect(currentValue(b.selected, field)).toBe(33)
  expect(a.selected.asset).toBe(next)
  expect(w.selected).toBe(before)
  expect(seen).toEqual([])
  a.commit()
  expect(w.selected).toBe(a.selected)
  expect(a.commit).toThrow('changed')
  expect(b.commit).toThrow('changed')
  expect(seen).toEqual([a.selected])
  w.undo()
  expect(w.selected).toBe(before)
  expect(b.commit).toThrow('changed')
})

it('publishes coherent selections, previews and commits to independent views', async () => {
  const w = new Workspace()
  const asset = await motion()
  const field = asset.fields[0]!
  const seen: unknown[] = []
  const detach = w.subscribe(() => {
    seen.push([w.viewVersion(), w.revision, w.preview?.value, w.selected?.writes.length])
  })
  const selected: (string | undefined)[] = []
  w.subscribe(() => selected.push(w.selected?.id))
  w.add([asset, asset])
  const first = w.selected!.id
  const second = w.items[1]!.id
  w.begin(field.id)
  w.move(23)
  w.finish()
  w.begin(field.id)
  w.select(second)
  w.cancel()
  w.select(second)
  w.undo()
  w.redo()
  w.begin(field.id)
  w.finish()
  w.clear()
  detach()
  w.add([asset])
  expect(seen).toEqual([
    [1, 1, undefined, 0],
    [2, 1, field.value, 0],
    [3, 1, 23, 0],
    [4, 2, undefined, 1],
    [5, 2, 23, 1],
    [6, 2, undefined, 0],
    [7, 3, undefined, 0],
    [8, 4, undefined, 1],
    [9, 4, 23, 1],
    [10, 4, undefined, 1],
    [11, 0, undefined, undefined],
  ])
  expect(selected).toEqual([
    first,
    first,
    first,
    first,
    first,
    second,
    first,
    first,
    first,
    first,
    undefined,
    w.selected!.id,
  ])
  expect(w.viewVersion()).toBe(12)
})

it('keeps selection, identity and the last writer independent across duplicate instances', async () => {
  const workspace = new Workspace()
  const asset = await motion()
  const [a, b] = asset.fields
  workspace.add([asset])
  const first = workspace.selected!
  workspace.duplicate()
  const id = workspace.selected!.id
  expect(first.id).not.toBe(id)
  const start = workspace.revision
  workspace.begin(b!.id)
  for (const angle of [10, 23, 41, 39]) workspace.move(angle)
  expect(workspace.preview?.value).toBe(39)
  expect(changes(workspace.selected!)).toEqual([])
  workspace.cancel()
  workspace.finish()
  expect(workspace.revision).toBe(start)
  workspace.begin(b!.id)
  for (const angle of [34, 27, 42]) workspace.move(angle)
  workspace.finish()
  workspace.finish()
  expect(workspace.revision).toBe(start + 1)
  expect(currentValue(first, b!)).toBe(50)
  expect(currentValue(workspace.selected!, b!)).toBe(42)
  workspace.begin(a!.id)
  workspace.move(35)
  workspace.finish()
  expect(workspace.selected!.writes.at(-1)?.field).toBe(a!.id)
  workspace.undo()
  expect(workspace.selected!.writes.at(-1)?.field).toBe(b!.id)
  workspace.undo()
  expect(changes(workspace.selected!)).toEqual([])
  workspace.redo()
  workspace.rename('Another shot')
  expect(workspace.canRedo).toBe(false)
  expect(workspace.selected!.id).toBe(id)
  const replacement = await motion()
  workspace.replace(replacement, workspace.capture())
  expect(workspace.selected!.asset).toBe(replacement)
  expect(workspace.selected!.id).toBe(id)
  workspace.undo()
  expect(workspace.selected!.asset).toBe(asset)
  expect(currentValue(workspace.selected!, b!)).toBe(42)
  workspace.redo()
  expect(workspace.items[0]).toBe(first)
})

it('rejects late work after a selection change, undo, or scene replacement', async () => {
  const w = new Workspace()
  const asset = await motion()
  w.add([asset, asset])
  const target = w.items[1]!.id
  w.select(target)
  w.begin(asset.fields[0]!.id)
  w.move(27)
  const before = w.capture()
  w.select(w.items[0]!.id)
  w.finish()
  w.select(target)
  expect(w.selected!.writes).toHaveLength(0)
  expect(() => w.replace(asset, before)).toThrow('changed')
  const ticket = w.capture()
  w.rename('New name')
  w.undo()
  expect(w.accepts(ticket)).toBe(false)
  w.clear()
  const old = w.capture()
  w.clear()
  expect(() => w.add([asset], old)).toThrow('changed')
  expect(w.items).toHaveLength(0)
})
