import { expect, it } from 'vitest'
import { inspectFile, inspectMember, prepareCopy, verifyCopy } from '../src/document/files'
import { inspectionReader } from '../src/document/inspection'
import { Workspace, changes } from '../src/document/workspace'
import { snapshot } from '../src/io/patch'
import { sampleCard } from './fixtures/kk'
import { sampleMotion } from './fixtures/vmd'
import { sampleVrma } from './fixtures/vrma'
import { sampleOutfit } from './fixtures/outfit'
import { sampleStudio } from './fixtures/studio'
import { sampleTimeline } from './fixtures/timeline'

it('snapshots extracted bytes and refuses stale or partial inspection windows', async () => {
  const bytes = sampleMotion()
  const pending = inspectMember(bytes, 'Camera.vmd')
  bytes.fill(0)
  const { source, inspection } = await pending
  const preview = await inspectionReader(source, inspection)
  expect(await preview.read(0, source.size)).toEqual(sampleMotion())
  await expect(inspectionReader(snapshot(source.blob), inspection)).rejects.toThrow('version')
  await expect(inspectionReader(source, { ...inspection!, bytes: bytes.slice(1) })).rejects.toThrow(
    'inspection window',
  )
  inspection!.bytes.fill(0)
  await expect(inspectionReader(source, inspection)).rejects.toThrow('digest mismatch')
  expect(await (await inspectionReader(source, undefined)).read(0, source.size)).toEqual(
    sampleMotion(),
  )
  expect(await preview.read(0, source.size)).toEqual(sampleMotion())
})

const examples = [
  {
    name: 'Timeline',
    make: sampleTimeline,
    first: { field: 'track/0/key/1', value: 0.125 },
    second: { field: 'track/0/key/0', value: 1.25 },
  },
  {
    name: 'Studio',
    make: sampleStudio,
    first: { field: 'camera/fov', value: 29 },
    second: { field: 'slot/4/fov', value: 48.5 },
  },
  {
    name: 'MMD',
    make: sampleMotion,
    first: { field: 'camera/1/fov', value: 42 },
    second: { field: 'camera/0/fov', value: 35 },
  },
  {
    name: 'KK',
    make: sampleCard,
    first: { field: 'b0', value: 1.13 },
    second: { field: 'f0', value: -0.16 },
  },
  {
    name: 'Outfit',
    make: sampleOutfit,
    first: { field: 'name', value: 'A'.repeat(140) },
    second: { field: 'name', value: 'Short' },
  },
  {
    name: 'VRMA',
    make: sampleVrma,
    first: { field: 'animation/1/channel/1/key/3', value: 0.375 },
    second: { field: 'animation/0/channel/1/key/3', value: 0.75 },
  },
] as const

it.each(examples)(
  'preserves $name across independent saves and catches discarded edits',
  async ({ make, first, second, name }) => {
    const original = make()
    const file = await inspectFile(snapshot(new Blob([original])), name)
    const workspace = new Workspace()
    workspace.add([file, file])
    workspace.select(workspace.items[1]!.id)
    const { copy: unmodified } = await prepareCopy(file.source, [])
    expect(new Uint8Array(await unmodified.arrayBuffer())).toEqual(original)
    workspace.begin(first.field)
    workspace.move(first.value)
    workspace.finish()
    workspace.undo()
    expect(changes(workspace.selected!)).toEqual([])
    workspace.redo()
    const updates = changes(workspace.selected!)
    expect(changes(workspace.items[0]!)).toEqual([])
    await expect(verifyCopy(file, unmodified, updates)).rejects.toThrow('Mismatch')
    const { copy } = await prepareCopy(file.source, updates)
    workspace.clear()
    const reopened = await inspectFile(snapshot(copy), name)
    const { copy: final } = await prepareCopy(reopened.source, [second])
    const result = await inspectFile(snapshot(final), name)
    for (const field of file.fields) {
      const expected =
        field.id === second.field
          ? second.value
          : field.id === first.field
            ? first.value
            : field.value
      const actual = result.fields.find((value) => value.id === field.id)!
      expect(actual.value).toBe(typeof expected === 'number' ? Math.fround(expected) : expected)
      if (file.format === 'card') {
        const view = new DataView(await final.arrayBuffer())
        expect(view.getFloat32(field.offset, false)).toBe(actual.value)
      }
    }
    expect(new Uint8Array(await file.source.blob.arrayBuffer())).toEqual(original)
  },
)

it('rejects invalid or ambiguous commands before delivering a copy', async () => {
  const source = snapshot(new Blob([sampleMotion()]))
  const edit = { field: 'camera/1/fov', value: 42 }
  for (const edits of [
    [edit, edit],
    [{ ...edit, field: 'unknown' }],
    [{ ...edit, value: -1 }],
    [{ ...edit, value: NaN }],
    [{ ...edit, value: 12.5 }],
  ]) {
    await expect(prepareCopy(source, edits)).rejects.toThrow()
  }
  await expect(prepareCopy(source, [edit], AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
})

it('keeps transferred inspection data separate from immutable storage and excludes large inputs', async () => {
  const file = sampleMotion()
  const source = snapshot(new Blob([file]))
  const { inspection } = await inspectFile(source, 'Small', undefined, true)
  expect(inspection!.range).toMatchObject({
    offset: 0,
    length: file.length,
    token: source.token,
    version: source.version,
  })
  const shown = structuredClone(inspection!.bytes, { transfer: [inspection!.bytes.buffer] })
  expect(shown).toEqual(file)
  shown.fill(0)
  expect(new Uint8Array(await source.blob.arrayBuffer())).toEqual(file)
  const big = snapshot(new Blob([file, new Uint8Array(65536)]))
  expect((await inspectFile(big, 'Large', undefined, true)).inspection).toBeUndefined()
})
