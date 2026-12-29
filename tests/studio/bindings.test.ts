import { decode, encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { sampleMixed } from '../fixtures/mixed'
import { mixedSample } from '../fixtures/assets'
import { Workspace, changes } from '../../src/document/workspace'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { readStudio } from '../../src/formats/studio'
import {
  bindingPlugin,
  encodeBindings,
  readBindings,
  resolveCast,
} from '../../src/formats/studio/bindings'
import { readPlugin, writeStudio } from '../../src/formats/studio/extension'
import { blobSource } from '../../src/io/source'
import { snapshot } from '../../src/io/patch'

it('changes just the second native assignment, reopens and reverses the operation', async () => {
  const original = await sampleMixed()
  const file = await inspectFile(snapshot(original), 'Studio.png')
  const cast = file.cast!
  expect(file.sections).toContain('External actors 2')
  expect(cast.actors.map((actor) => actor.node)).toEqual([12, 13])
  expect(cast.tracks.map((track) => track.node)).toEqual([undefined, 14, 15, undefined])
  const session = new Workspace()
  session.add([file])
  session.begin('binding/actor-2')
  session.move(1)
  session.finish()
  const edits = changes(session.selected!)
  session.undo()
  expect(changes(session.selected!)).toEqual([])
  session.redo()
  expect(changes(session.selected!)).toEqual([{ field: 'binding/actor-2', value: 1 }])
  const { copy } = await prepareCopy(file.source, edits)
  const expected = Buffer.from(await original.arrayBuffer())
  expected.writeUInt32LE(1, cast.offset + 4)
  expect(Buffer.from(await copy.arrayBuffer()).equals(expected)).toBe(true)
  session.clear()
  const load = await inspectFile(snapshot(copy), 'Reopen.png')
  const { index, dependency } = mixedSample()
  expect(load.cast!.assignments).toEqual([0, 1])
  const bindings = () => resolveCast(load.cast!, index).bindings
  expect(bindings().map((b) => b.target)).toEqual([
    'actor-2/work/left-effector/position',
    'actor-2/bone/wrist/position',
    'actor-2/gaze/eyes/direction',
    'actor-1/root/base/position',
  ])
  index.remove(dependency.token)
  expect(
    bindings()
      .filter((b) => b.status === 'unbound')
      .map((b) => b.track.id),
  ).toEqual(['reach'])
  index.upsert(dependency)
  expect(bindings()[0]?.target).toBe('actor-2/work/left-effector/position')
  const reversed = await prepareCopy(load.source, [{ field: 'binding/actor-2', value: 0 }])
  expect(
    Buffer.from(await reversed.copy.arrayBuffer()).equals(
      Buffer.from(await original.arrayBuffer()),
    ),
  ).toBe(true)
  for (const value of [-1, 1.5, 3]) {
    await expect(prepareCopy(file.source, [{ field: 'binding/actor-2', value }])).rejects.toThrow(
      'slot',
    )
  }
})

it('preserves target identities across unrelated scene and variable-length edits', async () => {
  const original = await sampleMixed()
  const file = await inspectFile(snapshot(original), 'Cast.png')
  const edits = [
    { field: 'camera/fov', value: 38 },
    { field: 'binding/actor-2', value: 2 },
    { field: 'track/0/key/1', value: 0.1234 },
  ]
  const { copy } = await prepareCopy(file.source, edits)
  expect(copy.size - original.size).toBe(3)
  const reopened = await inspectFile(snapshot(copy), 'Saved.png')
  const cast = reopened.cast!
  expect(cast.offset).toBe(file.cast!.offset + 3)
  expect(cast.tracks).toEqual(file.cast!.tracks)
  expect(cast.assignments).toEqual([0, 2])
  const { index } = mixedSample()
  expect(resolveCast(cast, index).bindings[0]).toMatchObject({
    status: 'unbound',
    target: null,
    message: 'Missing work target: left/hand',
  })
  const saved = blobSource(copy)
  const scene = await readStudio(saved)
  const previous = await readPlugin(saved, scene, bindingPlugin)
  const removed = await writeStudio(reopened.source, {
    plugin: { name: bindingPlugin, value: null, previous: previous! },
  })
  await expect(verifyCopy(file, removed, edits)).rejects.toThrow('structure')
  const wrong = Buffer.from(await copy.arrayBuffer())
  wrong.writeUInt32LE(2, cast.offset)
  await expect(verifyCopy(file, new Blob([wrong]), edits)).rejects.toThrow('binding/actor-1')
})

it('rejects invalid anchors, missing versions, broken slot tables and source conflicts', async () => {
  const source = blobSource(await sampleMixed())
  const scene = await readStudio(source)
  const record = await readPlugin(source, scene, bindingPlugin)
  const data = readBindings(record!, 0, scene)
  const { actors, choices, sources } = data
  expect(() =>
    encodeBindings(scene, { ...data, actors: [actors[0]!, { ...actors[1]!, node: 12 }] }, [0, 0]),
  ).toThrow('reused')
  expect(() =>
    encodeBindings(scene, { ...data, actors: [actors[0]!, { ...actors[1]!, node: 11 }] }, [0, 0]),
  ).toThrow('folder')
  expect(() =>
    encodeBindings(scene, { ...data, choices: [{ ...choices[0]!, version: '' }] }, [0, 0]),
  ).toThrow()
  expect(() =>
    encodeBindings(scene, { ...data, sources: [...sources, sources[0]!] }, [0, 0]),
  ).toThrow('unpinned')
  const [, payload] = decode(record!) as [number, Record<string, unknown>]
  expect(() => readBindings(encode([2, payload]), 0, scene)).toThrow('version')
  expect(() =>
    readBindings(encode([1, { ...payload, assignments: new Uint8Array(3) }]), 0, scene),
  ).toThrow('Incomplete')
  expect(() =>
    readBindings(encode([1, { ...payload, assignments: new Uint8Array(4) }]), 0, scene),
  ).toThrow('table size')
})
