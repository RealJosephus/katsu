import { describe, expect, it } from 'vitest'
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

// Replace the sample's folder and its single child with a character and an independent extension.
function embedded() {
  const scene = sampleStudio()
  const folder = 4 + 4 + 45 + 8 + 4
  const camera = 4 + 45 + 9 + 1
  const header = Buffer.alloc(4 + 4 + 45 + 4)
  header.writeInt32LE(1, 53)
  const actor = sampleCard().subarray(start)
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
  return { data, at: tree + header.length + actor.length }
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
