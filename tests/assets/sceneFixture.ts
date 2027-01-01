import { meshFixture } from './meshFixture'
import { child, parent, renderer, rigFixture } from './rigFixture'

function word(n: number) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}

export function pointer(id: bigint) {
  const b = Buffer.alloc(12)
  b.writeBigInt64LE(id, 4)
  return b
}

export function floats(...values: number[]) {
  const bytes = Buffer.alloc(4 * values.length)
  values.forEach((v, i) => bytes.writeFloatLE(v, 4 * i))
  return bytes
}

export function label(text: string) {
  const length = Buffer.byteLength(text)
  const value = Buffer.alloc(Math.ceil(length / 4) * 4)
  value.write(text)
  return Buffer.concat([word(length), value])
}

// Both source fixtures use native v17 classes without MonoScript IDs.
function types(bytes: Buffer) {
  const start = bytes.indexOf(0, 20) + 10
  const count = bytes.readUInt32LE(start - 4)
  const records: Buffer[] = []
  let next = start
  for (let i = 0; i < count; i++) {
    const n = bytes.readUInt32LE(next + 23)
    const strings = bytes.readUInt32LE(next + 27)
    const end = next + 31 + n * 24 + strings
    records.push(bytes.subarray(next, end))
    next = end
  }
  return { prefix: bytes.subarray(0, start), records, next }
}

export function wing(left: boolean) {
  const m = meshFixture()
  const b = m.bytes
  const sign = left ? -1 : 1
  const shift = sign / 8
  const points = [
    [1.95, 1.35],
    [0.33, 1.02],
    [0.1, 0],
    [1.66, -0.23],
    [0.62, -1.05],
  ] as const
  for (const [i, [x, y]] of points.entries()) {
    floats(sign * x - shift, y, 0, 0, 0, -1).copy(b, m.vertices + i * 40)
    const upper = i < 2 ? 1 : i === 2 ? 0.5 : 0
    const weight = left ? upper : 1 - upper
    floats(weight, 1 - weight, 0, 0).copy(b, m.influences + i * 32)
  }
  // Opposite winding in the mirrored mesh keeps all four normals facing -Z.
  if (!left) [1, 0, 2, 2, 3, 4].forEach((index, i) => b.writeUInt16LE(index, m.indices + 2 * i))
  for (let i = 0; i < 2; i++) {
    floats(1, 0, 0, shift, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1).copy(b, m.matrices + 64 * i)
  }
  function delta(index: number, dx: number, dy: number) {
    return Buffer.concat([floats(sign * dx, dy, 0, 0, 0, 0, 0, 0, 0), word(index)])
  }
  // One nonempty frame each for Open and Fold, both visible from the front.
  return Buffer.concat([
    label(left ? 'Left' : 'Right'),
    b.subarray(m.submesh - 4, m.shapes),
    word(3),
    delta(0, 0.5, 0.55),
    delta(1, 0.15, 0.45),
    delta(4, 0.4, -0.65),
    word(2),
    b.subarray(m.frames + 12, m.frames + 36),
    word(2),
    label('Open'),
    word(0x11000001),
    word(0),
    word(1),
    label('Fold'),
    word(0xf0000002),
    word(1),
    word(1),
    word(2),
    floats(100, 100),
    b.subarray(m.full + 16),
  ])
}

function payload(type: number, id: bigint, bytes: Buffer) {
  switch (type) {
    case 1:
      return Buffer.concat([
        bytes.subarray(0, 4 + 12 * bytes.readUInt32LE(0)),
        label(id === 1n ? 'Pivot' : 'Hinge'),
      ])
    case 4:
      floats(0, 0, 0, 1, 1, 1, 0, 0, 0, 1).copy(bytes, 12)
      return bytes
    case 137:
      return Buffer.concat([
        bytes.subarray(0, 28),
        word(2),
        pointer(id === renderer ? child : parent),
        pointer(id === renderer ? parent : child),
        word(2),
        pointer(21n),
        pointer(21n),
        word(2),
        floats(0, 0),
        pointer(parent),
      ])
    case 43:
      return wing(id === 43n)
    default:
      return bytes
  }
}

function wrap(file: Uint8Array, cab: string) {
  const name = Buffer.from(cab + '\0')
  const directory = Buffer.alloc(54 + name.length)
  directory.writeUInt32BE(1, 16)
  directory.writeUInt32BE(file.length, 20)
  directory.writeUInt32BE(file.length, 24)
  directory.writeUInt32BE(1, 30)
  directory.writeBigUInt64BE(BigInt(file.length), 42)
  directory.writeUInt32BE(4, 50)
  name.copy(directory, 54)
  const header = Buffer.alloc(46)
  header.write('UnityFS\0')
  header.writeUInt32BE(6, 8)
  header.write('5.x.x\0' + '5.6.2f1\0', 12)
  header.writeBigUInt64BE(BigInt(header.length + directory.length + file.length), 26)
  header.writeUInt32BE(directory.length, 34)
  header.writeUInt32BE(directory.length, 38)
  header.writeUInt32BE(0x40, 42)
  return new Uint8Array(Buffer.concat([header, directory, file]))
}

export function sceneRecords(shadows = false) {
  const rig = rigFixture(true, false, shadows)
  const { prefix, records, next } = types(rig.bytes)
  const count = rig.bytes.readUInt32LE(next)
  const oldTable = Math.ceil((next + 4) / 4) * 4
  const mesh = types(meshFixture().bytes).records[0]!
  const classes = records.map((record) => (record.readInt32LE(0) === 43 ? mesh : record))
  const objects = Array.from({ length: count }, (_, i) => {
    const row = oldTable + i * 20
    const id = rig.bytes.readBigInt64LE(row)
    const offset = rig.bytes.readUInt32BE(12) + rig.bytes.readUInt32LE(row + 8)
    const size = rig.bytes.readUInt32LE(row + 12)
    const index = rig.bytes.readUInt32LE(row + 16)
    const type = classes[index]!.readInt32LE(0)
    const data = payload(type, id, rig.bytes.subarray(offset, offset + size))
    return { id, index, data }
  })
  return { prefix, classes, objects }
}

export function assembleScene(
  { prefix, classes, objects }: ReturnType<typeof sceneRecords>,
  scripts: readonly bigint[] = [],
  externals: readonly string[] = [],
  cab = 'CAB-wings',
) {
  prefix.writeUInt32LE(classes.length, prefix.length - 4)
  const typesAndCount = Buffer.concat([prefix, ...classes, word(objects.length)])
  const table = Buffer.alloc(objects.length * 20)
  const blocks: Buffer[] = []
  let length = 0
  for (const [i, { id, index, data }] of objects.entries()) {
    const aligned = Math.ceil(length / 8) * 8
    blocks.push(Buffer.alloc(aligned - length), data)
    table.writeBigInt64LE(id, i * 20)
    table.writeUInt32LE(aligned, i * 20 + 8)
    table.writeUInt32LE(data.length, i * 20 + 12)
    table.writeUInt32LE(index, i * 20 + 16)
    length = aligned + data.length
  }
  const metadata = Buffer.concat([
    typesAndCount,
    Buffer.alloc((4 - (typesAndCount.length % 4)) % 4),
    table,
    word(scripts.length),
    ...scripts.map(pointer),
    word(externals.length),
    ...externals.map((path) => Buffer.concat([Buffer.alloc(21), Buffer.from(path + '\0')])),
    Buffer.alloc(1),
  ])
  const start = Math.ceil(metadata.length / 16) * 16
  metadata.writeUInt32BE(metadata.length - 20, 0)
  metadata.writeUInt32BE(start + length, 4)
  metadata.writeUInt32BE(start, 12)
  const file = new Uint8Array(
    Buffer.concat([metadata, Buffer.alloc(start - metadata.length), ...blocks]),
  )
  return { file, bundle: wrap(file, cab) }
}

/** Two mirrored wings, sharing a pivot and hinge in opposite slot orders. */
export function sceneFixture() {
  return assembleScene(sceneRecords())
}
