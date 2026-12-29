import { decode, encode } from '@msgpack/msgpack'
import { describe, expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { changes, Workspace } from '../../src/document/workspace'
import { sampleCard, samplePreview } from '../fixtures/kk'
import { cardKind } from '../../src/formats/kk/png'
import { readStudio } from '../../src/formats/studio'
import { sampleStudio } from '../fixtures/studio'
import { patch, snapshot, verifyPatch } from '../../src/io/patch'
import { blobSource, byteSource, memorySource, span } from '../../src/io/source'

const start = samplePreview().length
const tree = start + 8 + 4
const fov = 513

function extension(version: number, length: number) {
  const header = Buffer.alloc(13)
  header.write('\x04KKEx')
  header.writeInt32LE(version, 5)
  header.writeInt32LE(length, 9)
  return header
}

function actorWithStatus() {
  const raw = Buffer.from(sampleCard().subarray(start))
  const version = 5 + raw[4]!
  const preview = version + 1 + raw[version]!
  const table = preview + 4 + raw.readUInt32LE(preview)
  const length = table + 4 + raw.readUInt32LE(table)
  const blocks = decode(raw.subarray(table + 4, length)) as {
    lstInfo: { name: string; pos: number; size: number }[]
  }
  const status = blocks.lstInfo.at(-1)!
  expect(status.name).toBe('Status')
  const values = encode(
    {
      version: '0.0.0',
      other: { eyesOpenMax: 0.125, eyesBlink: false },
      eyesOpenMax: 0.875,
      eyesBlink: true,
      mouthOpenMax: 0.75,
    },
    { forceFloat32: true },
  )
  status.size = values.length
  const directory = encode(blocks)
  raw.writeUInt32LE(directory.length, table)
  raw.writeBigUInt64LE(BigInt(status.pos + status.size), length)
  return {
    bytes: Buffer.concat([
      raw.subarray(0, table + 4),
      directory,
      raw.subarray(length, length + 8 + status.pos),
      values,
    ]),
    statusSize: values.length,
  }
}

// Replace the sample's folder and its single child with a character and an independent extension.
function embedded() {
  const scene = sampleStudio()
  const folder = 4 + 4 + 45 + 8 + 4
  const camera = 4 + 45 + 9 + 1
  const header = Buffer.alloc(4 + 4 + 45 + 4)
  header.writeInt32LE(1, 53)
  const { bytes: actor, statusSize } = actorWithStatus()
  const sidecar = Buffer.alloc(5380 - 13)
  // A map containing one opaque binary value, including a false boundary marker.
  sidecar.set([0x81, 0xa1, 0x78, 0xc5, 0x14, 0xf1])
  sidecar.write('\x04KKEx', 35)
  const records = Buffer.alloc(12 + 33 + 4 + 1 + 40 + 22 + 8 + 2 + 4 + 10)
  const pose = Buffer.alloc(8 + 4 + 4 + 4 + 4 + 4)
  const data = Buffer.concat([
    scene.subarray(0, tree),
    header,
    actor,
    extension(2, sidecar.length),
    sidecar,
    records,
    Buffer.from('\x02{}'),
    pose,
    scene.subarray(tree + folder + camera),
    extension(3, 1),
    Buffer.from([0x80]),
  ])
  return {
    data,
    at: tree + header.length + actor.length,
    statusSize,
    actorSize: header.length + actor.length + 5380 + records.length + 3 + pose.length,
  }
}

function twoActors() {
  const { data, at, statusSize, actorSize } = embedded()
  const duplicate = Buffer.from(data.subarray(tree, tree + actorSize))
  duplicate.writeInt32LE(42, 0)
  duplicate.writeInt32LE(42, 8)
  data.writeInt32LE(2, tree - 4)
  const file = Buffer.concat([data.subarray(0, tree), duplicate, data.subarray(tree)])
  return { file, at, statusSize, actorSize }
}

describe('Studio cameras', () => {
  it('reads the working camera separately from objects and all ten slots', async () => {
    const bytes = sampleStudio()
    const reader = memorySource(bytes)
    expect(await cardKind(reader)).toBe('studio')
    const scene = await readStudio(reader)
    expect(scene).toMatchObject({
      version: '1.0.4.2',
      rootCount: 1,
      objectCount: 2,
      characterCount: 0,
      sidecars: [],
    })
    expect(scene.fields).toHaveLength(11)
    expect(scene.fields[0]).toEqual({
      id: 'camera/fov',
      label: 'Camera FOV',
      value: 23,
      offset: fov,
      encoding: 'f32le',
      unit: 'degrees',
    })
    for (let i = 1; i <= 10; i++)
      expect(scene.fields[i]).toMatchObject({
        id: 'slot/' + i + '/fov',
        value: 30 + i,
        offset: fov + 44 * i,
      })
  })

  it('preserves the first edit across a second save and detects stale scene data', async () => {
    const file = sampleStudio()
    const source = snapshot(new Blob([file]))
    // 29 degrees in little-endian float32, independent of the scene parser.
    const delta = [{ at: span(source, fov, 4), data: Uint8Array.of(0, 0, 232, 65) }]
    const output = patch(source, delta)
    await expect(verifyPatch(source, source.blob, delta)).rejects.toThrow(/Unexpected output/)
    await expect(verifyPatch(source, output, delta)).resolves.toBeGreaterThan(0)
    const scene = await readStudio(blobSource(output))
    expect(scene.fields[0]!.value).toBe(29)
    const reopened = snapshot(output)
    const slot = scene.fields[4]!
    const second = patch(reopened, [
      { at: span(reopened, slot.offset, 4), data: Uint8Array.of(0, 0, 16, 66) },
    ])
    const check = await readStudio(blobSource(second))
    expect(check.fields.map((field) => field.value)).toEqual([
      29, 31, 32, 33, 36, 35, 36, 37, 38, 39, 40,
    ])
    expect(new DataView(file.buffer).getFloat32(fov, true)).toBe(23)
  })

  it("distinguishes a character sidecar from the scene's final extension", async () => {
    const { data, at } = embedded()
    const scene = await readStudio(memorySource(data))
    expect(scene.characterCount).toBe(1)
    expect(scene.sidecars).toHaveLength(1)
    expect(scene.sidecars[0]).toMatchObject({ offset: at, length: 5380 })
    expect(scene.fields[0]!.value).toBe(23)
    const source = snapshot(new Blob([Uint8Array.from(data)]))
    const edited = patch(source, [
      { at: span(source, scene.fields[0]!.offset, 4), data: Uint8Array.of(0, 0, 232, 65) },
    ])
    const after = Buffer.from(await edited.arrayBuffer())
    expect(after.subarray(at, at + 5380)).toEqual(data.subarray(at, at + 5380))
    expect(after.subarray(-14)).toEqual(data.subarray(-14))
    expect((await readStudio(blobSource(edited))).fields[0]!.value).toBe(29)
    for (const [offset, n] of [
      [at + 5, 3],
      [at + 9, -1],
      [at + 9, 5368],
      [at + 9, 2147483647],
      [data.length - 5, 10],
    ] as const) {
      const bad = Buffer.from(data)
      bad.writeInt32LE(n, offset)
      await expect(readStudio(memorySource(bad))).rejects.toThrow()
    }
  })

  it('resolves two actors by original key and keeps eye and mouth storage distinct', async () => {
    const { file, at, statusSize, actorSize } = twoActors()
    const scene = await readStudio(memorySource(file))
    expect(scene.characterCount).toBe(2)
    expect(scene.fields.slice(11).map((f) => [f.id, f.value, f.unit, f.encoding])).toEqual(
      [42, 0].flatMap((id) => [
        ['character/' + id + '/eyes', 0.875, 'weight', 'f32be'],
        ['character/' + id + '/blink', 1, 'flag', 'bool'],
        ['character/' + id + '/mouth', 0, 'weight', 'f32le'],
      ]),
    )
    const [eye, blink, mouth] = scene.fields.slice(14)
    expect(file[eye!.offset - 1]).toBe(0xca)
    expect(file[blink!.offset]).toBe(0xc3)
    expect(mouth!.offset).toBe(at + actorSize + 5380 + 12 + 33)
    file.writeFloatBE(0.682, eye!.offset)
    file[blink!.offset] = 0xc2
    file.writeFloatLE(0.247, mouth!.offset)
    const actual = await readStudio(memorySource(file))
    expect(actual.fields.slice(11).map((f) => f.value)).toEqual([
      0.875,
      1,
      0,
      Math.fround(0.682),
      0,
      Math.fround(0.247),
    ])
    const end = at + actorSize
    expect(decode(file.subarray(end - statusSize, end))).toEqual({
      version: '0.0.0',
      other: { eyesOpenMax: 0.125, eyesBlink: false },
      eyesOpenMax: Math.fround(0.682),
      eyesBlink: false,
      mouthOpenMax: 0.75,
    })
    for (const [pos, tag] of [
      [eye!.offset - 1, 0xcb],
      [blink!.offset, 1],
    ] as const) {
      const bad = Buffer.from(file)
      bad[pos] = tag
      await expect(readStudio(memorySource(bad))).rejects.toThrow()
    }
  })

  it('distinguishes character attachment groups from hidden control keys', async () => {
    const { data, at } = embedded()
    const records = at + 5380
    const camera = sampleStudio().subarray(
      tree + 4 + 4 + 45 + 8 + 4,
      tree + 4 + 4 + 45 + 8 + 4 + 59,
    )
    const controls = Buffer.alloc(2 * 48 + 12)
    for (const pos of [0, 48]) {
      controls.writeInt32LE(1, pos)
      controls.writeInt32LE(2000, pos + 4) // Dictionary index, outside the dicKey namespace
      controls.writeInt32LE(500 + pos, pos + 8)
    }
    controls.writeInt32LE(1, 96)
    controls.writeInt32LE(1234, 100)
    controls.writeInt32LE(1, 104)
    const file = Buffer.concat([
      data.subarray(0, records),
      controls,
      camera,
      data.subarray(records + 12),
    ])
    const scene = await readStudio(memorySource(file))
    expect(scene.nextKey).toBe(549)
    expect(scene.objects[1]).toMatchObject({ key: 11, parent: 0, attachment: 1234, kind: 5 })
    const mouth = scene.fields.find((field) => field.id === 'character/0/mouth')!
    file.writeInt32LE(987, mouth.offset + 5)
    expect((await readStudio(memorySource(file))).nextKey).toBe(988)
  })

  it('saves expressions after a camera edit, preserving the other actor and both sidecars', async () => {
    const { file } = twoActors()
    const source = snapshot(new Blob([file]))
    const original = await inspectFile(source, 'scene.png')
    const { copy } = await prepareCopy(source, [{ field: 'camera/fov', value: 29 }])
    const restored = await inspectFile(snapshot(copy), 'saved.png')
    const scene = new Workspace()
    scene.add([restored, restored])
    scene.select(scene.items[1]!.id)
    const [eye, blink, mouth] = restored.fields.slice(14)
    const edits = [
      { field: 'character/0/eyes', value: 0.682 },
      { field: 'character/0/blink', value: 0 },
      { field: 'character/0/mouth', value: 0.247 },
    ]
    for (const edit of edits) {
      scene.begin(edit.field)
      scene.move(edit.value)
      scene.finish()
    }
    expect(changes(scene.items[0]!)).toEqual([])
    for (let i = 0; i < edits.length; i++) scene.undo()
    expect(changes(scene.selected!)).toEqual([])
    for (let i = 0; i < edits.length; i++) scene.redo()
    const updates = changes(scene.selected!)
    expect(updates).toEqual(edits.map(({ field, value }) => ({ field, value: Math.fround(value) })))
    await expect(verifyCopy(restored, copy, updates)).rejects.toThrow('Mismatch')
    const { copy: saved } = await prepareCopy(restored.source, updates)
    const expected = Buffer.from(file)
    expected.writeFloatLE(29, original.fields[0]!.offset)
    expected.writeFloatBE(0.682, eye!.offset)
    expected[blink!.offset] = 0xc2
    expected.writeFloatLE(0.247, mouth!.offset)
    expect(Buffer.from(await saved.arrayBuffer())).toEqual(expected)
    const reopened = await inspectFile(snapshot(saved), 'edited.png')
    expect(reopened.fields[0]!.value).toBe(29)
    expect(reopened.fields.slice(11).map((field) => field.value)).toEqual([
      0.875,
      1,
      0,
      Math.fround(0.682),
      0,
      Math.fround(0.247),
    ])
    const back = [0, 14, 15, 16].map((index) => ({
      field: original.fields[index]!.id,
      value: original.fields[index]!.value,
    }))
    const { copy: reverted } = await prepareCopy(reopened.source, back)
    expect(Buffer.from(await reverted.arrayBuffer())).toEqual(file)
  })

  it('checks each expression type before recording an edit or writing a copy', async () => {
    const { file } = twoActors()
    const source = snapshot(new Blob([file]))
    const scene = new Workspace()
    scene.add([await inspectFile(source, 'scene.png')])
    for (const edit of [
      { field: 'character/42/blink', value: 0.5 },
      { field: 'character/0/blink', value: 2 },
      { field: 'character/42/eyes', value: 1.1 },
      { field: 'character/0/mouth', value: -0.5 },
    ]) {
      await expect(prepareCopy(source, [edit])).rejects.toThrow()
      scene.begin(edit.field)
      expect(() => scene.move(edit.value)).toThrow()
      scene.cancel()
      expect(changes(scene.selected!)).toEqual([])
    }
  })

  it.each(['1.0.0', '1.0.3'])('accepts the measured %s camera layout', async (version) => {
    const file = sampleStudio()
    const bytes = Buffer.concat([
      file.subarray(0, start),
      Buffer.from('\x05' + version),
      file.subarray(start + 8),
    ])
    const source = memorySource(bytes)
    expect(await cardKind(source)).toBe('studio')
    expect((await readStudio(source)).fields[0]!.offset).toBe(fov - 2)
  })

  it('bounds reads independently of opaque plugin data and observes cancellation', async () => {
    const length = 128 * 1024 * 1024
    const prefix = Buffer.concat([sampleStudio(), extension(3, length)])
    let total = 0
    const source = byteSource(
      { token: 'scene', version: 'first', size: prefix.length + length },
      async (range) => {
        total += range.length
        const bytes = new Uint8Array(range.length)
        bytes.set(prefix.subarray(range.offset, range.offset + range.length))
        return { origin: range, bytes }
      },
    )
    expect((await readStudio(source)).fields[0]!.value).toBe(23)
    expect(total).toBeLessThan(32768)
    await expect(readStudio(source, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    })
  })

  it('rejects malformed trees, unknown versions and trailing bytes without searching for markers', async () => {
    const source = Buffer.from(sampleStudio())
    for (const [offset, value] of [
      [tree - 4, -1],
      [tree - 4, 0x7fffffff],
      [tree, 77],
      [tree + 4, 6],
      [fov - 40, 9],
      [fov, 0x7fc00000],
    ] as const) {
      const bad = Buffer.from(source)
      bad.writeInt32LE(value, offset)
      await expect(readStudio(memorySource(bad))).rejects.toThrow()
    }
    const unsupported = Buffer.from(source)
    unsupported.write('2.0.0.0', start + 1)
    await expect(cardKind(memorySource(unsupported))).rejects.toThrow(/Unsupported/)
    await expect(readStudio(memorySource(unsupported))).rejects.toThrow(/Unsupported/)
    for (const bad of [
      source.subarray(0, -1),
      source.subarray(0, fov),
      Buffer.concat([source, source]),
    ]) {
      await expect(readStudio(memorySource(bad))).rejects.toThrow()
    }
  })
})
