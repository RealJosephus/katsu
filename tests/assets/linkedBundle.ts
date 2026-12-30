import { words } from './archive'

function text(s: string) {
  return Buffer.concat([words(s.length), Buffer.from(s), Buffer.alloc((4 - (s.length % 4)) % 4)])
}

function pointer(id: bigint, file = 0) {
  const bytes = Buffer.alloc(12)
  bytes.writeInt32LE(file)
  bytes.writeBigInt64LE(id, 4)
  return bytes
}

export function treeBuilder() {
  const nodes: Buffer[] = []
  let strings = ''
  function symbol(value: string) {
    const offset = strings.length
    strings += value + '\0'
    return offset
  }
  function field(level: number, type: string, name: string, size = -1, aligned = type === 'Array') {
    const node = Buffer.alloc(24)
    node.writeInt16LE(1)
    node[2] = level
    node[3] = Number(type === 'Array' || type === 'TypelessData')
    node.writeUInt32LE(symbol(type), 4)
    node.writeUInt32LE(symbol(name), 8)
    node.writeInt32LE(size, 12)
    node.writeInt32LE(nodes.length, 16)
    if (aligned) node.writeInt32LE(0x4000, 20)
    nodes.push(node)
  }
  function string(level: number, name: string) {
    field(level, 'string', name)
    field(level + 1, 'Array', 'Array')
    field(level + 2, 'int', 'size', 4)
    field(level + 2, 'char', 'data', 1)
  }
  function build() {
    return Buffer.concat([words(nodes.length, strings.length), ...nodes, Buffer.from(strings)])
  }
  return { field, string, build }
}

// A self-describing script type with local, missing, null and external references.
function typeTree() {
  const { field, string, build } = treeBuilder()
  field(0, 'MonoBehaviour', 'Base')
  string(1, 'm_Name')
  for (const name of ['peer', 'absent', 'empty', 'shared']) {
    field(1, 'PPtr<Object>', name, 12)
    field(2, 'int', 'm_FileID', 4)
    field(2, 'SInt64', 'm_PathID', 8)
  }
  field(1, 'StreamingInfo', 'stream')
  field(2, 'unsigned int', 'offset', 4)
  field(2, 'unsigned int', 'size', 4)
  string(2, 'path')
  return build()
}

export function linkedBundle() {
  const peer = -9007199254740993n
  function script(name: string, link: bigint, path: string) {
    return Buffer.concat([
      text(name),
      pointer(link),
      pointer(55n),
      pointer(0n),
      pointer(7n, 1),
      words(3, 5),
      text(path),
    ])
  }
  const main = script('North', peer, 'archive:/CAB-set/map.resS')
  const other = script('South', peer, 'archive:/CAB-other/map.resS')
  const types = Buffer.concat([
    Buffer.from('5.6.3f1\0'),
    words(5),
    Buffer.of(1),
    words(1, 114),
    Buffer.of(0, 255, 255),
    Buffer.alloc(32),
    typeTree(),
    words(2),
  ])
  const secondOffset = Math.ceil(main.length / 8) * 8
  const metadata = Buffer.concat([
    types,
    Buffer.alloc((4 - (types.length % 4)) % 4),
    pointer(7n).subarray(4),
    words(0, main.length, 0),
    pointer(peer).subarray(4),
    words(secondOffset, other.length, 0),
    words(0, 1),
    Buffer.alloc(1),
    Buffer.alloc(16, 0xab),
    words(0),
    Buffer.from('shared.assets\0\0'),
  ])
  const start = Math.ceil((20 + metadata.length) / 16) * 16
  const file = Buffer.alloc(start + secondOffset + other.length)
  file.writeUInt32BE(metadata.length)
  file.writeUInt32BE(file.length, 4)
  file.writeUInt32BE(17, 8)
  file.writeUInt32BE(start, 12)
  metadata.copy(file, 20)
  main.copy(file, start)
  other.copy(file, start + secondOffset)
  return serializedBundle(file)
}

export function serializedBundle(file: Uint8Array) {
  const resource = Buffer.from('abcLIMExyz')
  const payload = Buffer.concat([file, resource])
  const directory = Buffer.alloc(34)
  directory.writeUInt32BE(1, 16)
  directory.writeUInt32BE(payload.length, 20)
  directory.writeUInt32BE(payload.length, 24)
  directory.writeUInt32BE(2, 30)
  function member(name: string, offset: number, size: number, flags: number) {
    const row = Buffer.alloc(20)
    row.writeBigUInt64BE(BigInt(offset))
    row.writeBigUInt64BE(BigInt(size), 8)
    row.writeUInt32BE(flags, 16)
    return Buffer.concat([row, Buffer.from(name + '\0')])
  }
  const table = Buffer.concat([
    directory,
    member('CAB-set', 0, file.length, 4),
    member('map.resS', file.length, resource.length, 0),
  ])
  const header = Buffer.alloc(46)
  header.write('UnityFS\0')
  header.writeUInt32BE(6, 8)
  header.write('5.x.x\0' + '5.6.3f1\0', 12)
  header.writeBigUInt64BE(BigInt(header.length + table.length + payload.length), 26)
  header.writeUInt32BE(table.length, 34)
  header.writeUInt32BE(table.length, 38)
  header.writeUInt32BE(0x40, 42)
  return Buffer.concat([header, table, payload])
}
