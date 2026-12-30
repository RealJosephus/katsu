import { words } from '../assets/archive'
import { treeBuilder } from '../assets/linkedBundle'

function text(s: string) {
  const b = Buffer.from(s)
  return Buffer.concat([words(b.length), b, Buffer.alloc((4 - (b.length % 4)) % 4)])
}

function type(script: boolean) {
  const { field, string, build } = treeBuilder()
  field(0, script ? 'MonoScript' : 'MonoBehaviour', 'Base')
  function pointer(type: string, name: string) {
    field(1, 'PPtr<' + type + '>', name, 12)
    field(2, 'int', 'm_FileID', 4)
    field(2, 'SInt64', 'm_PathID', 8)
  }
  if (!script) {
    pointer('GameObject', 'm_GameObject')
    field(1, 'UInt8', 'm_Enabled', 1, true)
    pointer('MonoScript', 'm_Script')
  }
  string(1, 'm_Name')
  if (!script) {
    field(1, 'Param', 'list')
    field(2, 'Array', 'Array', -1, false)
    field(3, 'int', 'size', 4)
    field(3, 'Param', 'data')
    field(4, 'vector', 'list')
    field(5, 'Array', 'Array', -1, false)
    field(6, 'int', 'size', 4)
    string(6, 'data')
  }
  return Buffer.concat([
    words(script ? 115 : 114),
    Buffer.of(0, 255, 255),
    Buffer.alloc(script ? 16 : 32),
    build(),
  ])
}

export const tableId = -9007199254740997n

export function studioTables(
  tables: readonly { name: string; rows: readonly (readonly string[])[] }[],
  script = 'ExcelData',
) {
  const id = (n: bigint) => {
    const b = Buffer.alloc(8)
    b.writeBigInt64LE(n)
    return b
  }
  const header = Buffer.concat([
    Buffer.from('5.6.3f1\0'),
    words(5),
    Buffer.of(1),
    words(2),
    type(true),
    type(false),
    words(tables.length + 1),
  ])
  const directory = [header, Buffer.alloc((4 - (header.length % 4)) % 4)]
  const data: Buffer[] = []
  let pos = 0
  function record(key: bigint, index: number, bytes: Buffer) {
    const padding = (8 - (pos % 8)) % 8
    pos += padding
    directory.push(id(key), words(pos, bytes.length, index))
    data.push(Buffer.alloc(padding), bytes)
    pos += bytes.length
  }
  record(11n, 0, text(script))
  for (const [i, { name, rows }] of tables.entries()) {
    record(
      tableId + BigInt(i),
      1,
      Buffer.concat([
        Buffer.alloc(12),
        words(1, 0),
        id(11n),
        text(name),
        words(rows.length),
        ...rows.flatMap((row) => [words(row.length), ...row.map(text)]),
      ]),
    )
  }
  const metadata = Buffer.concat([...directory, words(0, 0), Buffer.of(0)])
  const start = Math.ceil((20 + metadata.length) / 16) * 16
  const b = Buffer.concat([Buffer.alloc(start), ...data])
  b.writeUInt32BE(metadata.length)
  b.writeUInt32BE(b.length, 4)
  b.writeUInt32BE(17, 8)
  b.writeUInt32BE(start, 12)
  metadata.copy(b, 20)
  return b
}
