import { expect, it } from 'vitest'
import { readSerializedFile } from '../../src/assets/serialized'
import { readStudioTable } from '../../src/formats/studio/table'
import { memorySource } from '../../src/io/source'
import { studioTables, tableId } from '../fixtures/studioTable'

const name = 'Bone_00'
const rows = [['Id', 'Joint', 'Label'], [], ['5', '', 'Empty'], ['7', 'arm', 'Left \u2605']]
const selected = { name, rows }

async function open(bytes: Buffer) {
  const source = memorySource(bytes)
  const file = await readSerializedFile(source)
  return { source, file }
}

it('reads aligned UTF-8 cells by exact asset name and only scans headers of adjacent sheets', async () => {
  const { source, file } = await open(studioTables([{ name: name + '0', rows }, selected]))
  const reads: number[] = []
  const other = file.objects.get(tableId)!.range
  const table = await readStudioTable(
    {
      ...source,
      read(offset, size, signal) {
        if (offset >= other.offset && offset < other.offset + other.length) reads.push(size)
        return source.read(offset, size, signal)
      },
    },
    file,
    name,
  )
  expect(table).toEqual({
    name,
    rows,
    pathId: tableId + 1n,
    range: file.objects.get(tableId + 1n)!.range,
  })
  expect(reads).toEqual([32 + name.length])
  await expect(readStudioTable(source, file, 'Bone')).rejects.toThrow('Missing')
  await expect(readStudioTable({ ...source, version: 'later' }, file, name)).rejects.toThrow(
    'Source version',
  )
  const controller = new AbortController()
  controller.abort(new Error('Cancelled'))
  await expect(readStudioTable(source, file, name, controller.signal)).rejects.toThrow('Cancelled')
})

it('rejects duplicate names, foreign scripts, shifted records, invalid UTF-8 and excessive counts', async () => {
  const bytes = studioTables([selected])
  const { file } = await open(bytes)
  const start = file.objects.get(tableId)!.range.offset
  const mutate = (change: (b: Buffer) => void) => {
    const copy = Buffer.from(bytes)
    change(copy)
    return copy
  }
  const cases: readonly [Buffer, RegExp][] = [
    [studioTables([selected, selected]), /Ambiguous/],
    [studioTables([selected], 'Other'), /script/],
    [mutate((b) => b.writeInt32LE(1, start + 16)), /local script/],
    [mutate((b) => b.writeInt32LE(-1, start + 28)), /name length/],
    [mutate((b) => b.writeInt32LE(65537, start + 40)), /count/],
    [mutate((b) => b.writeInt32LE(4097, start + 44)), /count/],
    [mutate((b) => b.writeInt32LE(200, start + 48)), /Truncated string/],
    [mutate((b) => b.writeUInt8(255, start + 52)), /UTF-8/],
    [mutate((b) => b.writeInt32LE(0, start + 40)), /trailing/],
  ]
  for (const [b, reason] of cases) {
    const { source, file } = await open(b)
    await expect(readStudioTable(source, file, name)).rejects.toThrow(reason)
  }
})
