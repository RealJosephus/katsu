// A type-tree-free player resource with procedural color ramps.
export function makerSkinFiles() {
  const keys = [
    'rect_01_01',
    'sm_base',
    'sm_select',
    'btn_02',
    'sld_bar_01',
    'sld_thumb_01',
    'mm_face',
    'mm_face_on',
    'mm_body',
    'mm_body_on',
    'btn_01',
    'scl_back',
    'scl_handle',
    'separate',
    'menu_top',
    'up',
    'down',
    'prev',
    'next',
    'toggle_back',
    'toggle_check',
  ]
  const output = Buffer.alloc(4096)
  let pos = 20
  function word(value: number) {
    pos = output.writeUInt32LE(value, pos)
  }
  function text(value: string) {
    word(value.length)
    pos += output.write(value, pos)
    pos = Math.ceil(pos / 4) * 4
  }
  pos += output.write('5.6.2f1\0', pos)
  word(19)
  pos++
  word(1)
  word(28)
  pos++
  pos = output.writeInt16LE(-1, pos)
  pos += 16
  word(keys.length)
  pos = Math.ceil(pos / 4) * 4
  let row = pos
  pos += 20 * keys.length
  word(0)
  word(0)
  pos++
  output.writeUInt32BE(pos - 20, 0)
  output.writeUInt32BE(17, 8)
  const base = (pos = Math.ceil(pos / 16) * 16)
  output.writeUInt32BE(base, 12)
  const resources: Buffer[] = []
  let cursor = 0
  for (const [index, key] of keys.entries()) {
    const start = pos
    text(key)
    const size =
      key === 'separate' ? 20 : key.startsWith('mm_') ? 64 : key === 'sld_thumb_01' ? 40 : 32
    const height = key === 'separate' ? 8 : size
    const bytes = Buffer.alloc(size * height * 4)
    for (let j = 0; j < size * height; j++) {
      bytes.set([index * 20, j % size, Math.floor(j / size), 255], j * 4)
    }
    resources.push(bytes)
    for (const n of [
      size,
      height,
      bytes.length,
      4,
      1,
      0,
      1,
      2,
      1,
      0,
      0,
      1,
      6,
      1,
      0,
      cursor,
      bytes.length,
    ])
      word(n)
    text('sharedassets2.assets.resS')
    cursor += bytes.length
    row = output.writeBigInt64LE(9007199254741000n + BigInt(index), row)
    row = output.writeUInt32LE(start - base, row)
    row = output.writeUInt32LE(pos - start, row) + 4
  }
  output.writeUInt32BE(pos, 4)
  return { assets: output.subarray(0, pos), resource: Buffer.concat(resources) }
}
