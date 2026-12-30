import { decode, encode } from '@msgpack/msgpack'
import { describe, expect, it } from 'vitest'
import { snapshot } from '../../src/io/patch'
import { blobSource, byteSource, maxWindow, memorySource } from '../../src/io/source'
import { readStudio } from '../../src/formats/studio'
import { rootFolder } from '../../src/formats/studio/folder'
import {
  locatePlugin,
  readPlugin,
  verifyStudio,
  writeStudio,
  type StudioEdit,
} from '../../src/formats/studio/extension'
import { sampleStudio, sampleStudioWithFolders } from '../fixtures/studio'

const sample = sampleStudio()
const name = 'example.binding'
const first = encode([1, { bindings: encode({ folder: 12, role: 'prop' }) }])
const second = encode([
  1,
  { bindings: encode({ folder: 12, role: 'actor', archive: 'scene/root' }) },
])

function header(size: number) {
  const data = Buffer.alloc(13)
  data.write('\x04KKEx')
  data.writeInt32LE(3, 5)
  data.writeInt32LE(size, 9)
  return data
}

function extended(payload: Uint8Array) {
  return new Blob([sample, header(payload.length), Uint8Array.from(payload)], { type: 'image/png' })
}

async function opened(blob: Blob) {
  const source = blobSource(blob)
  const scene = await readStudio(source)
  return { source, scene }
}

describe('Studio hierarchy and scene extensions', () => {
  it('resumes nested lists in native order and retains the complete byte range at every level', async () => {
    const depth = 1024
    const source = sampleStudioWithFolders([{ key: 12, name: 'Next root' }])
    const base = await readStudio(memorySource(source))
    const child = base.objects[1]!.range
    const folders = Array.from({ length: depth }, (_, i) => {
      const row = Buffer.from(rootFolder({ key: 100 + i, name: 'Path' }).subarray(4))
      row.writeInt32LE(1, row.length - 4)
      return row
    })
    const input = Buffer.concat([
      source.subarray(0, child.offset),
      ...folders,
      source.subarray(child.offset),
    ])
    const scene = await readStudio(memorySource(input))
    expect(scene.rootCount).toBe(2)
    expect(scene.objectCount).toBe(depth + 3)
    let start = child.offset
    const end = child.offset + child.length + folders.reduce((n, row) => n + row.length, 0)
    for (const [i, row] of folders.entries()) {
      const node = scene.objects[1 + i]!
      expect([node.key, node.parent, node.range.offset, node.range.length]).toEqual([
        100 + i,
        i === 0 ? 10 : 99 + i,
        start,
        end - start,
      ])
      start += row.length
    }
    expect(scene.objects[depth + 1]).toMatchObject({
      key: 11,
      parent: 99 + depth,
      range: { offset: start, length: child.length },
    })
    expect(scene.objects.at(-1)).toMatchObject({
      key: 12,
      parent: null,
      range: { offset: end + 4 },
    })
    const copy = await writeStudio(snapshot(new Blob([input])), {
      folders: [{ key: scene.nextKey, name: 'After' }],
    })
    const reopened = await readStudio(blobSource(copy))
    expect(reopened.objects.at(-1)).toMatchObject({ key: 100 + depth, parent: null, name: 'After' })
    expect(reopened.objects[0]!.range.length).toBe(scene.objects[0]!.range.length)
    input.writeInt32LE(10, start + 4)
    await expect(readStudio(memorySource(input))).rejects.toThrow('Invalid object key')
  })

  it('reserves the keys for pending siblings before traversing a large child list', async () => {
    const source = sampleStudioWithFolders([{ key: 12, name: 'Pending' }])
    const base = await readStudio(memorySource(source))
    const header = Buffer.from(source.subarray(0, base.objects[1]!.range.offset))
    const count = 99999
    header.writeInt32LE(count, header.length - 4)
    const input = Buffer.concat([header, Buffer.alloc(49 * count)])
    await expect(readStudio(memorySource(input))).rejects.toThrow(
      'Object tree exceeds traversal limits',
    )
  })

  it('distinguishes roots from children with the same name and reserves hidden target keys', async () => {
    const rows = [
      { key: 13, name: 'Close-up', visible: false },
      { key: 3, name: 'Close-up', position: [1, 2, 3], scale: [2, 3, 4], rotation: [5, 6, 7] },
    ] as const
    const input = sampleStudioWithFolders(rows)
    const scene = await readStudio(memorySource(input))
    expect(scene.nextKey).toBe(14)
    expect(scene.rootCount).toBe(3)
    expect(scene.objects.map((x) => [x.kind, x.key, x.parent, x.name, x.visible])).toEqual([
      [3, 10, null, 'Cameras', true],
      [5, 11, 10, 'Close-up', true],
      [3, 13, null, 'Close-up', false],
      [3, 3, null, 'Close-up', true],
    ])
    expect(scene.objects[3]).toMatchObject(rows[1])
    expect(scene.objects[0]!.range.offset).toBe(scene.roots.offset + 4)
    expect(scene.objects[0]!.range.length).toBe(4 + 45 + 8 + 4 + 4 + 45 + 9 + 1)

    // Replace the first root and its child with a route containing a point and an aid target.
    const tree = scene.roots.offset
    const root = Buffer.from(input.subarray(tree, tree + 4 + 4 + 45 + 8 + 4))
    root.writeInt32LE(4, 4)
    root.writeInt32LE(0, root.length - 4)
    const route = Buffer.alloc(4 + 94 + 3 + 4 + 3)
    route.writeInt32LE(1)
    route.writeInt32LE(200, 4)
    route.writeInt32LE(910, 4 + 48 + 4)
    route.write('\x02{}', route.length - 3)
    const tail = input.subarray(tree + scene.objects[0]!.range.length + 4)
    const path = Buffer.concat([input.subarray(0, tree), root, route, tail])
    const rig = await readStudio(memorySource(path))
    expect(rig.nextKey).toBe(911)
    const source = snapshot(new Blob([path]))
    await expect(writeStudio(source, { folders: [{ key: 910, name: 'Busy' }] })).rejects.toThrow(
      'reserved',
    )
    const appended = await writeStudio(source, { folders: [{ key: 911, name: 'Free' }] })
    expect((await opened(appended)).scene.nextKey).toBe(912)
  })

  it('creates a scene plugin and standard folders together, then edits only the binding', async () => {
    const original = snapshot(new Blob([sample], { type: 'image/png' }))
    const { source, scene } = await opened(original.blob)
    expect(scene.extension).toBeNull()
    expect(await readPlugin(source, scene, name)).toBeUndefined()
    const folders = [
      { key: 12, name: 'A'.repeat(127) + '\u30e2', rotation: [0, 0, 45] },
      { key: 13, name: 'Stage', position: [-0.5, 0, 0] },
      { key: 14, name: 'Prop', visible: false },
    ] as const
    const request = { folders, plugin: { name, value: first } }
    const copy = await writeStudio(original, request)
    expect(copy.type).toBe('image/png')
    const one = await opened(copy)
    expect(one.scene.objects.slice(2)).toMatchObject(folders)
    expect(one.scene.nextKey).toBe(15)
    const located = (await locatePlugin(one.source, one.scene, name))!
    expect(await one.source.read(located.offset, located.length)).toEqual(first)
    await expect(locatePlugin(blobSource(copy), one.scene, name)).rejects.toThrow('version')
    const prior = await readPlugin(one.source, one.scene, name)
    expect(prior).toEqual(first)
    const saved = await writeStudio(snapshot(copy), {
      plugin: { name, value: second, previous: prior! },
    })
    const two = await opened(saved)
    expect(await readPlugin(two.source, two.scene, name)).toEqual(second)
    const payload = await two.source.read(two.scene.extension!.offset, two.scene.extension!.length)
    expect(decode(payload)).toEqual({ [name]: decode(second) })
    const unbound = await writeStudio(snapshot(saved), {
      plugin: { name, value: null, previous: second },
    })
    expect(new Uint8Array(await unbound.arrayBuffer())).toEqual(sampleStudioWithFolders(folders))
    const three = await opened(unbound)
    expect(three.scene.objects.slice(2)).toMatchObject(folders)
    expect(await locatePlugin(three.source, three.scene, name)).toBeUndefined()
    expect(new Uint8Array(await original.blob.arrayBuffer())).toEqual(sample)
  })

  it('replaces a middle value and keeps every other encoded byte and original map width', async () => {
    // A non-minimal root map, a nil plugin, a non-minimal string key and an opaque extension.
    const prefix = Buffer.concat([
      Buffer.from([0xdf, 0, 0, 0, 3, 0xa1, 65, 0xc0, 0xda, 0, name.length]),
      Buffer.from(name),
    ])
    const suffix = Buffer.from([0xa1, 66, 0x92, 1, 0x81, 0xa1, 67, 0xd4, 1, 43])
    const file = (value: Uint8Array) => extended(Buffer.concat([prefix, value, suffix]))
    const original = snapshot(file(first))
    const edit = { plugin: { name, value: second, previous: first } }
    const saved = await writeStudio(original, edit)
    expect(await saved.arrayBuffer()).toEqual(await file(second).arrayBuffer())
    const restored = await writeStudio(snapshot(saved), {
      plugin: { name, value: first, previous: second },
    })
    expect(await restored.arrayBuffer()).toEqual(await original.blob.arrayBuffer())
    const unbound = await writeStudio(snapshot(saved), {
      plugin: { name, value: null, previous: second },
    })
    expect(await unbound.arrayBuffer()).toEqual(
      await extended(
        Buffer.concat([Buffer.from([0xdf, 0, 0, 0, 2, 0xa1, 65, 0xc0]), suffix]),
      ).arrayBuffer(),
    )
    const bad = Buffer.from(await saved.arrayBuffer())
    bad[bad.length - 1] = 45
    await expect(verifyStudio(original, new Blob([bad]), edit)).rejects.toThrow(
      'Unexpected Studio change',
    )
    await expect(verifyStudio(original, original.blob, edit)).rejects.toThrow('mismatch')
    const wrongFov = Buffer.from(await saved.arrayBuffer())
    wrongFov.writeFloatLE(29, 513)
    await expect(verifyStudio(original, new Blob([wrongFov]), edit)).rejects.toThrow(
      'Unexpected Studio change',
    )
  })

  it('grows a fixmap without normalizing existing values or touching native data', async () => {
    const values = Object.fromEntries(
      Array.from({ length: 15 }, (_, i) => ['Plugin ' + i, [0, { item: i }]]),
    )
    const payload = encode(values)
    expect(payload[0]).toBe(0x8f)
    const source = snapshot(extended(payload))
    const copy = await writeStudio(source, { plugin: { name, value: first } })
    const { scene } = await opened(copy)
    const raw = Buffer.from(await copy.arrayBuffer())
    expect(raw.subarray(scene.extension!.offset)).toEqual(
      Buffer.concat([Buffer.from([0xde, 0, 16]), payload.subarray(1), encode(name), first]),
    )
    expect(raw.subarray(0, sample.length)).toEqual(Buffer.from(sample))
    expect((await writeStudio(source, {})).size).toBe(source.size)
  })

  it('locates across an opaque value larger than the read window without expanding it', async () => {
    const length = maxWindow * 2
    const big = Buffer.from([0x82, 0xa1, 65, 0xc6, 8, 0, 0, 0])
    const end = Buffer.concat([encode(name), first])
    const start = Buffer.concat([sample, header(big.length + length + end.length), big])
    const size = start.length + length + end.length
    let received = 0
    const source = byteSource({ token: 'scene', version: 'large', size }, async (range) => {
      received += range.length
      const bytes = new Uint8Array(range.length)
      for (let i = 0; i < range.length; i++) {
        const absolute = i + range.offset
        bytes[i] = start[absolute] ?? end[absolute - size + end.length] ?? 0
      }
      return { origin: range, bytes }
    })
    const scene = await readStudio(source)
    expect(await readPlugin(source, scene, name)).toEqual(first)
    expect((await locatePlugin(source, scene, 'A'))!.length).toBe(length + 5)
    await expect(readPlugin(source, scene, 'A')).rejects.toThrow('window')
    expect(received).toBeLessThan(128 * 1024)
  })

  it('rejects invalid roots, ambiguous keys, damaged values and truncated containers', async () => {
    for (const payload of [
      encode([]),
      encode({ one: null }).subarray(0, 4),
      Uint8Array.of(0x82, 0xa1, 65, 0xc0, 0xa1, 65, 0xc0),
      Uint8Array.of(0x81, 0x01, 0xc0, 0xc0),
      Uint8Array.of(0x81, 0xa1, 65, 0xc1),
      Uint8Array.of(0x81, 0xa1, 65, 0xca, 0, 0),
      Uint8Array.of(0x81, 0xa1, 65, 0xdc, 0xff, 0xff),
      Uint8Array.of(0x80, 0xc0),
      Uint8Array.of(0x81, 0xa1, 65, ...Array(66).fill(0x91), 0xc0),
    ]) {
      const file = extended(payload)
      const { source, scene } = await opened(file)
      await expect(readPlugin(source, scene, name)).rejects.toThrow()
      await expect(
        writeStudio(snapshot(file), { plugin: { name, value: first } }),
      ).rejects.toThrow()
    }
  })

  it('fails closed on missing, stale or invalid commands without changing the source', async () => {
    const file = extended(encode({ [name]: decode(first) }))
    const source = snapshot(file)
    const edits: StudioEdit[] = [
      { plugin: { name, value: first } },
      { plugin: { name, value: null, previous: second } },
      { plugin: { name: 'missing', value: first, previous: first } },
      { plugin: { name: 'missing', value: null } },
      { plugin: { name: '', value: first } },
      { plugin: { name: 'bad', value: encode([]) } },
      { plugin: { name: 'bad', value: encode([1, []]) } },
      { plugin: { name: 'bad', value: encode([-1, {}]) } },
      { plugin: { name: 'bad', value: encode([0x80000000, {}]) } },
      { folders: [{ key: 10, name: 'collision' }] },
      {
        folders: [
          { key: 12, name: 'first' },
          { key: 12, name: 'second' },
        ],
      },
      { folders: [{ key: 0x80000000, name: 'overflow' }] },
      { folders: [{ key: 12, name: '\ud83d' }] },
      { folders: [{ key: 12, name: 'overflow', position: [1e60, 0, 0] }] },
    ]
    for (const edit of edits) await expect(writeStudio(source, edit)).rejects.toThrow()
    const before = await file.arrayBuffer()
    await expect(writeStudio(source, {}, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(await (await writeStudio(source, {})).arrayBuffer()).toEqual(before)
  })
})
