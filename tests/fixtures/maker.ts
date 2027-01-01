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
    'SpriteAtlasTexture-custom_ui_a-128x128-fmt4',
    'list_line_a03',
    'sel_01',
    'radio_back',
    'radio_check',
    'btnKind',
    'btnKindOn',
    'window_back',
    'thumb_sel',
    'close',
    'Background',
  ]
  const sprites = ['dd_main03', 'dd_sub03']
  const total = keys.length + sprites.length
  const output = Buffer.alloc(8192)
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
  word(2)
  for (const id of [28, 213]) {
    word(id)
    pos++
    pos = output.writeInt16LE(-1, pos)
    pos += 16
  }
  word(total)
  pos = Math.ceil(pos / 4) * 4
  let row = pos
  pos += 20 * total
  word(0)
  word(0)
  pos++
  output.writeUInt32BE(pos - 20, 0)
  output.writeUInt32BE(17, 8)
  const base = (pos = Math.ceil(pos / 16) * 16)
  output.writeUInt32BE(base, 12)
  const resources: Buffer[] = []
  let cursor = 0
  const id = (i: number) => 9007199254741000n + BigInt(i)
  function record(start: number, index: number, type: number) {
    row = output.writeBigInt64LE(id(index), row)
    row = output.writeUInt32LE(start - base, row)
    row = output.writeUInt32LE(pos - start, row)
    row = output.writeUInt32LE(type, row)
  }
  for (const [index, key] of keys.entries()) {
    const start = pos
    text(key)
    const size = key.startsWith('SpriteAtlas')
      ? 128
      : key === 'separate'
        ? 20
        : key.startsWith('mm_') || key === 'thumb_sel'
          ? 64
          : key === 'sld_thumb_01'
            ? 40
            : 32
    const height = key === 'separate' ? 8 : size
    const bytes = Buffer.alloc(key === 'Background' ? 5460 : size * height * 4)
    for (let j = 0; j < size * height; j++) {
      bytes.set([index * 20, j % size, Math.floor(j / size), 255], j * 4)
    }
    resources.push(bytes)
    for (const n of [
      size,
      height,
      bytes.length,
      4,
      key === 'Background' ? 6 : 1,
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
    record(start, index, 0)
  }
  for (const [index, name] of sprites.entries()) {
    const start = pos
    text(name)
    const x = 5 + index * 51,
      y = 12 + index * 39
    const f = (i: number, n: number) => output.writeFloatLE(n, pos + i)
    const u = (i: number, n: number) => output.writeUInt32LE(n, pos + i)
    ;[0, 0, 32, 32, 0, 0, 7, 6, 7, 7, 100, 0.5, 0.5].forEach((n, i) => f(4 * i, n))
    output.writeBigInt64LE(id(keys.findIndex((k) => k.startsWith('SpriteAtlas'))), pos + 64)
    u(84, 1)
    u(92, 6)
    u(104, 4)
    u(132, 12)
    u(152, 4)
    u(156, 8)
    u(192, 80)
    ;[x, y, 32, 32, 0, 0, x, y].forEach((n, i) => f(276 + i * 4, n))
    u(308, 67)
    ;[100, x + 16, 100, y + 16].forEach((n, i) => f(312 + i * 4, n))
    pos += 328
    record(start, keys.length + index, 1)
  }
  output.writeUInt32BE(pos, 4)
  return { assets: output.subarray(0, pos), resource: Buffer.concat(resources) }
}
