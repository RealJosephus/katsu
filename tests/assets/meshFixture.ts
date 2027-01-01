import { meshLayout } from '../../src/assets/meshLayout'

export const meshId = -9007199254740993n

/** A five-point fan with two material ranges and two independent UV channels. */
export function meshFixture({
  colors = true,
  triangles = 1,
  skin = true,
  split = true,
  half = false,
} = {}) {
  const b = Buffer.alloc(32768 + triangles * 6)
  let pos = 20
  function raw(text: string) {
    pos += b.write(text, pos)
  }
  function u32(...values: number[]) {
    for (const n of values) pos = b.writeUInt32LE(n >>> 0, pos)
  }
  function f32(...values: number[]) {
    for (const n of values) pos = b.writeFloatLE(n, pos)
  }
  function pad(n = 4) {
    pos = Math.ceil(pos / n) * n
  }
  function text(value: string) {
    u32(Buffer.byteLength(value))
    raw(value)
    pad()
  }
  function box() {
    f32(0, 0, 0, 4, 2, 1)
  }

  raw('5.6.2f1\0')
  u32(19)
  b[pos++] = 1
  u32(1)
  const classAt = pos
  u32(43)
  pos++
  pos = b.writeInt16LE(-1, pos)
  pos += 16
  const fields = meshLayout()
  const labels = fields.map((f) => f.type + '\0' + f.name + '\0').join('')
  u32(fields.length, labels.length)
  const root = pos
  let offset = 0
  for (const [i, f] of fields.entries()) {
    pos = b.writeInt16LE(f.version, pos)
    b[pos++] = f.level
    b[pos++] = f.flags
    u32(offset, offset + f.type.length + 1, f.byteSize, i, f.metaFlags)
    offset += f.type.length + f.name.length + 2
  }
  raw(labels)
  u32(1)
  pad()
  pos = b.writeBigInt64LE(meshId, pos)
  u32(0)
  const sizeAt = pos
  u32(0, 0, 0, 0)
  pos++
  b.writeUInt32BE(pos - 20, 0)
  b.writeUInt32BE(17, 8)
  pad(16)
  const body = pos
  b.writeUInt32BE(body, 12)

  text('Fan \u2726')
  u32(2)
  const submesh = pos
  u32(0, 3 * triangles, 0, 0, 3)
  box()
  u32(6 * triangles, 3, 0, 2, 3)
  box()

  // Empty frame at the end of the sparse table, then two nonempty frames.
  const shapes = pos
  u32(3)
  for (const id of [1, 4, 0]) {
    f32(id, 0, 1, 0, id, 2, 0, 3, id)
    u32(id)
  }
  u32(3)
  const frames = pos
  u32(3, 0, 0)
  u32(0, 2, 0x101)
  u32(2, 1, 0x1)
  u32(2)
  text('Open')
  const channel = pos
  u32(0x11000001, 0, 2)
  text('Fold')
  u32(0xf0000002, 2, 1)
  const full = pos
  u32(3)
  f32(25, 75, 100)

  u32(skin ? 2 : 0)
  const matrices = pos
  if (skin) {
    for (const x of [3, -4]) f32(1, 0, 0, x, 0, 1, 0, 1, 0, 0, 1, 2, 0, 0, 0, 1)
    u32(3, 0xf0000000, 7, 123)
  } else u32(0)
  u32(0xc0000001)
  const flags = pos
  u32(0x01000100)

  const indexSize = pos
  u32(6 * (triangles + 1))
  const indices = pos
  for (let i = 0; i < triangles; i++) {
    for (const n of [0, 1, 2]) pos = b.writeUInt16LE(n, pos)
  }
  for (const n of [2, 4, 3]) pos = b.writeUInt16LE(n, pos)
  pad()
  u32(skin ? 5 : 0)
  const influences = pos
  if (skin) {
    for (let i = 0; i < 5; i++) {
      f32(1.25, -0.25, 0, -0)
      u32(0, 1, -1, 1000)
    }
  }

  const mask = pos
  u32(colors ? 0x8f : 0x8b, 5, 8)
  const descriptors = pos
  const stream = Number(split)
  const start = split ? 0 : 24
  const uvOffset = start + (colors ? 4 : 0)
  const uvSize = half ? 4 : 8
  for (const descriptor of [
    [0, 0, 0, 3],
    [0, 12, 0, 3],
    colors ? [stream, start, 2, 4] : [0, 0, 0, 0],
    [stream, uvOffset, Number(half), 2],
    [stream, uvOffset + uvSize, 0, 2],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, split ? 24 : uvOffset + uvSize + 8, Number(half), 4],
  ]) {
    for (const byte of descriptor) b[pos++] = byte
  }
  const dataSize = pos
  const first = half ? 160 : split ? 208 : 200
  u32(first + 5 * (uvSize + 8 + (colors ? 4 : 0)))
  const vertices = pos
  function attributes(i: number) {
    if (colors) u32(0xfe7f0200 + i)
    if (half) u32(0x38000000 + i)
    else f32(i, 0.5)
    f32(-1, i)
  }
  for (let i = 0; i < 5; i++) {
    f32(i, -2, 1, 0, 1, 0)
    if (!split) attributes(i)
    if (half) u32(0x80003c00, 0xbc007bff)
    else f32(1, 0, 0, -1)
  }
  if (split) {
    // Pad stream zero to 16 bytes relative to the vertex payload.
    if (!half) u32(0xffffffff, 0xffffffff)
    for (let i = 0; i < 5; i++) attributes(i)
  }

  const packed = pos
  // Ten empty packed vectors with five min/range pairs and a UV descriptor.
  pos += 164
  box()
  u32(0, 3, 0xff121314, 0)
  b.writeUInt32LE(pos - body, sizeAt)
  b.writeUInt32BE(pos, 4)
  return {
    bytes: b.subarray(0, pos),
    body,
    sizeAt,
    root,
    classAt,
    submesh,
    shapes,
    frames,
    channel,
    full,
    matrices,
    flags,
    indexSize,
    indices,
    influences,
    mask,
    descriptors,
    dataSize,
    vertices,
    packed,
  }
}
