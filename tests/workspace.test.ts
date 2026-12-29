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
