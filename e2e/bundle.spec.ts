import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { crc32 } from 'node:zlib'
import { openRuntime } from './browser'
import { archive } from '../tests/assets/archive'

const first = 9007199254740992n
const second = first + 1n

// Two TextAssets in a little-endian v17 serialized file, followed by a resource stream.
function contents() {
  const data = Buffer.alloc(176)
  data.writeUInt32BE(93, 0)
  data.writeUInt32BE(160, 4)
  data.writeUInt32BE(17, 8)
  data.writeUInt32BE(128, 12)
  data.write('5.6.3f1\0', 20)
  data.writeInt32LE(5, 28)
  data.writeUInt32LE(1, 33)
  data.writeInt32LE(49, 37)
  data.writeInt16LE(-1, 42)
  data.writeUInt32LE(2, 60)
  for (const [index, name] of ['Lake', 'Fire'].entries()) {
    const at = 64 + index * 20
    data.writeBigInt64LE(index ? second : first, at)
    data.writeUInt32LE(index * 16, at + 8)
    data.writeUInt32LE(16, at + 12)
    const start = 128 + index * 16
    data.writeUInt32LE(4, start)
    data.write(name, start + 4)
    data.writeUInt32LE(4, start + 8)
    data.write(index ? 'warm' : 'cyan', start + 12)
  }
  data.write('aaaaaaaaaaaaaaaa', 160)
  return data
}

function bundle() {
  const raw = contents()
  // The second object crosses a raw/LZ4 boundary. Nine literals, a ten-byte
  // match at distance one and a final run of five literals.
  const packed = Buffer.concat([
    Buffer.from([0x96]),
    raw.subarray(152, 161),
    Buffer.from([1, 0, 0x50]),
    raw.subarray(171),
  ])
  const path = Buffer.from('CAB-lights\0')
  const resource = Buffer.from('lights.resS\0')
  const table = Buffer.alloc(44 + 40 + path.length + resource.length)
  table.writeUInt32BE(2, 16)
  table.writeUInt32BE(152, 20)
  table.writeUInt32BE(152, 24)
  table.writeUInt32BE(24, 30)
  table.writeUInt32BE(packed.length, 34)
  table.writeUInt16BE(2, 38)
  table.writeUInt32BE(2, 40)
  table.writeBigUInt64BE(160n, 52)
  table.writeUInt32BE(4, 60)
  path.copy(table, 64)
  const next = 64 + path.length
  table.writeBigUInt64BE(160n, next)
  table.writeBigUInt64BE(16n, next + 8)
  resource.copy(table, next + 20)
  const compressed = Buffer.concat([Buffer.from([0xf0, table.length - 15]), table])
  const header = Buffer.alloc(46)
  header.write('UnityFS\0')
  header.writeUInt32BE(6, 8)
  header.write('5.x.x\0' + '5.6.3f1\0', 12)
  header.writeBigUInt64BE(BigInt(46 + 152 + packed.length + compressed.length), 26)
  header.writeUInt32BE(compressed.length, 34)
  header.writeUInt32BE(table.length, 38)
  header.writeUInt32BE(0xc3, 42)
  return Buffer.concat([header, raw.subarray(0, 152), packed, compressed])
}

test('reads an object across blocks and selects adjacent 64-bit IDs independently', async ({
  page,
}) => {
  const bytes = bundle()
  await openRuntime(page)
  const [file, result] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(
      async ({ data, id }) => {
        const { run, snapshot, download, copyName } = window.runtime
        const url = '/assets/unity.js'
        const { unityFileOrigin }: typeof import('../src/assets/unity') = await import(url)
        const file = new File([Uint8Array.from(data)], 'lights.unity3d', {
          type: 'application/octet-stream',
        })
        const signal = new AbortController().signal
        const { asset } = await run(
          { kind: 'open', source: snapshot(file), name: file.name },
          signal,
        )
        const directory = asset.bundle!
        const input = { source: asset.source, inspection: asset.inspection, directory, ordinal: 0 }
        const table = await run({ kind: 'objects', ...input }, signal)
        const matches = table.objects.filter((o) => o.pathId.includes(id))
        const { offset, length } = matches[0]!
        const start = directory.files[0]!.offset + offset
        const blocks = directory.blocks.filter(
          (b) => b.offset < start + length && b.offset + b.size > start,
        )
        const range = { ...unityFileOrigin(directory, 0), offset, length }
        const object = await run({ kind: 'logical', ...input, range }, signal)
        const other = unityFileOrigin(directory, 1)
        const resource = await run(
          {
            kind: 'logical',
            ...input,
            ordinal: 1,
            range: { ...other, offset: 0, length: other.size },
          },
          signal,
        )
        const mismatch = await run({ kind: 'logical', ...input, ordinal: 1, range }, signal).then(
          () => null,
          (e: Error) => e.message,
        )
        const { copy } = await run({ kind: 'copy', source: asset.source, edits: [] }, signal)
        download(copy, copyName(asset.name, asset.format))
        return {
          table,
          matches,
          tableKind: directory.tableKind,
          paths: directory.files.map((f) => f.path),
          blocks: blocks.map((b) => b.kind),
          object: [...object.bytes],
          resource: [...resource.bytes],
          mismatch,
        }
      },
      { data: [...bytes], id: second.toString() },
    ),
  ])
  expect(result.tableKind).toBe(3)
  expect(result.paths).toEqual(['CAB-lights', 'lights.resS'])
  expect(result.table).toMatchObject({
    format: 17,
    engine: '5.6.3f1',
    objects: [
      { pathId: first.toString(), classId: 49, offset: 128, length: 16 },
      { pathId: second.toString(), classId: 49, offset: 144, length: 16 },
    ],
  })
  expect(result.matches).toEqual([result.table.objects[1]])
  expect(result.blocks).toEqual([0, 2])
  expect(Buffer.from(result.object)).toEqual(contents().subarray(144, 160))
  expect(Buffer.from(result.resource)).toEqual(Buffer.alloc(16, 0x61))
  expect(result.mismatch).toContain('Source version changed')
  expect(file.suggestedFilename()).toBe('lights.copy.unity3d')
  expect(await readFile(await file.path())).toEqual(bytes)
})

test('releases failed and cancelled readers before retrying on the same bundle', async ({
  page,
}) => {
  await openRuntime(page)
  const readers: string[] = []
  page.on('worker', (worker) => readers.push(worker.url()))
  const input = await page.evaluateHandle(
    async (data) => {
      const { run, snapshot } = window.runtime
      const file = new File([Uint8Array.from(data)], 'lights.unity3d', {
        type: 'application/octet-stream',
      })
      const { asset } = await run(
        { kind: 'open', source: snapshot(file), name: file.name },
        new AbortController().signal,
      )
      return {
        source: asset.source,
        inspection: asset.inspection,
        directory: asset.bundle!,
        ordinal: 0,
      }
    },
    [...bundle()],
  )
  const error = await input.evaluate((value) =>
    window.runtime.run({ kind: 'geometry', ...value }, new AbortController().signal).then(
      () => null,
      (e: Error) => e.message,
    ),
  )
  expect(error).toContain('No SkinnedMeshRenderer')
  expect(readers).toHaveLength(1)
  const objects = () =>
    input.evaluate((value) =>
      window.runtime.run({ kind: 'objects', ...value }, new AbortController().signal),
    )
  const recovered = await objects()
  expect(recovered.objects[0]!.pathId).toBe(first.toString())
  expect(readers).toHaveLength(2)
  const aborted = await input.evaluate(async (value) => {
    const cancel = new AbortController()
    const work = window.runtime.run({ kind: 'objects', ...value }, cancel.signal)
    cancel.abort()
    return work.then(
      () => null,
      (e: Error) => e.name,
    )
  })
  expect(aborted).toBe('AbortError')
  expect(await objects()).toEqual(recovered)
  expect(readers).toHaveLength(3)
  await input.dispose()
})

for (const method of [0, 8]) {
  test(
    'reuses one worker to inspect a nested UnityFS archive with ZIP method ' + method,
    async ({ page }) => {
      const payload = bundle()
      const { bytes } = archive([{ name: 'abdata/day.unity3d', method, bytes: payload }])
      await openRuntime(page)
      const readers: string[] = []
      page.on('worker', (worker) => readers.push(worker.url()))
      const result = await page.evaluate(
        async (data) => {
          const { run, snapshot } = window.runtime
          const signal = new AbortController().signal
          const file = new File([Uint8Array.from(data)], 'pack.zipmod', { type: 'application/zip' })
          const { asset: pack } = await run(
            { kind: 'open', source: snapshot(file), name: file.name },
            signal,
          )
          const member = pack.members![0]!
          const input = { source: pack.source, ordinal: 0, offset: member.localOffset }
          const checked = await run({ kind: 'checkMember', ...input }, signal)
          const { asset } = await run(
            { kind: 'member', ...input, inspection: pack.inspection },
            signal,
          )
          const { objects } = await run(
            {
              kind: 'objects',
              source: asset.source,
              inspection: asset.inspection,
              directory: asset.bundle!,
              ordinal: 0,
            },
            signal,
          )
          return {
            checked,
            method: member.method,
            path: member.name,
            name: asset.name,
            crc: asset.sections.flatMap(
              (section) =>
                section.match(/(?:Range access, )?CRC-32 (verified|unchecked)$/)?.[0] ?? [],
            ),
            ids: objects.map((o) => o.pathId),
          }
        },
        [...bytes],
      )
      expect(result.method).toBe(method)
      expect(result.checked).toMatchObject({ size: payload.length, checksum: crc32(payload) })
      expect(result.path).toBe('abdata/day.unity3d')
      expect(result.name).toBe('day.unity3d')
      expect(result.crc).toEqual([
        method === 0 ? 'Range access, CRC-32 unchecked' : 'CRC-32 verified',
      ])
      expect(result.ids).toEqual([first.toString(), second.toString()])
      expect(readers).toHaveLength(1)
    },
  )
}
