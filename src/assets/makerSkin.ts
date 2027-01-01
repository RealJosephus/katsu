import { readSpans, span, type ByteSource, type Span } from '../io/source'
import { readSerializedFile, type SerializedObject } from './serialized'

const widths = {
  mm_face: 64,
  mm_face_on: 64,
  mm_body: 64,
  mm_body_on: 64,
  sm_base: 32,
  sm_select: 32,
  rect_01_01: 32,
  sld_bar_01: 32,
  sld_thumb_01: 40,
  btn_02: 32,
  btn_01: 32,
  scl_back: 32,
  scl_handle: 32,
  separate: 20,
  menu_top: 32,
  up: 32,
  down: 32,
  prev: 32,
  next: 32,
  toggle_back: 32,
  toggle_check: 32,
  list_line_a03: 32,
  sel_01: 32,
  radio_back: 32,
  radio_check: 32,
  btnKind: 32,
  btnKindOn: 32,
  window_back: 32,
  thumb_sel: 64,
  close: 32,
  Background: 32,
} as const

const atlasName = 'SpriteAtlasTexture-custom_ui_a-128x128-fmt4'
const atlasWidth = 128
const dropdowns = ['dd_main03', 'dd_sub03'] as const
type Dropdown = (typeof dropdowns)[number]
type Texture = keyof typeof widths | typeof atlasName
export type MakerSprite = keyof typeof widths | Dropdown
export interface MakerTexture {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8ClampedArray<ArrayBuffer>
}
export type MakerSkin = ReadonlyMap<MakerSprite, MakerTexture>

const utf8 = new TextDecoder('utf-8', { fatal: true })
const streamName = 'sharedassets2.assets.resS'

/** Texture2D without a type tree, Unity 5.6.2f1 Windows player. Accept only
 * streamed RGBA32 UI textures from the supplied sibling. */
function descriptor(bytes: Uint8Array, stream: ByteSource) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const length = view.getUint32(0, true)
  if (length > 64 || length + 4 > bytes.length) return
  const name = utf8.decode(bytes.subarray(4, length + 4))
  if (name !== atlasName && !Object.hasOwn(widths, name)) return
  const sprite = name as Texture
  const width = sprite === atlasName ? atlasWidth : widths[sprite]
  const height = sprite === 'separate' ? 8 : width
  const start = 4 + Math.ceil(length / 4) * 4
  const at = (offset: number) => view.getUint32(start + offset, true)
  const levels = sprite === 'Background' ? 6 : 1
  const count = levels === 6 ? 5460 : width * height * 4
  if (
    start + 72 + Math.ceil(streamName.length / 4) * 4 !== bytes.length ||
    at(0) !== width ||
    at(4) !== height ||
    at(8) !== count ||
    at(12) !== 4 ||
    at(16) !== levels ||
    at(24) !== 1 ||
    at(28) !== 2 ||
    at(52) !== 1 ||
    at(56) !== 0 ||
    at(64) !== count ||
    at(68) !== streamName.length ||
    utf8.decode(bytes.subarray(start + 72, start + 72 + streamName.length)) !== streamName
  )
    throw new Error('Unsupported Maker texture: ' + sprite)
  return { sprite, range: span(stream, at(60), count) }
}

/** Packed full-rect sprites in the same player version. Verify the quad
 * layout before reading the texture rectangle and the local Texture2D link. */
function dropdown(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const length = view.getUint32(0, true)
  if (length > 64 || length + 4 > bytes.length) return
  const name = utf8.decode(bytes.subarray(4, length + 4))
  if (name !== 'dd_main03' && name !== 'dd_sub03') return
  const start = 4 + Math.ceil(length / 4) * 4
  const at = (i: number) => view.getUint32(start + i, true)
  const float = (i: number) => view.getFloat32(start + i, true)
  if (
    bytes.length !== start + 328 ||
    ![0, 0, 32, 32, 0, 0, 7, 6, 7, 7].every((n, i) => float(i * 4) === n) ||
    at(60) !== 0 ||
    at(72) !== 0 ||
    view.getBigInt64(start + 76, true) !== 0n ||
    at(84) !== 1 ||
    at(92) !== 6 ||
    at(104) !== 4 ||
    at(132) !== 12 ||
    at(152) !== 4 ||
    at(156) !== 8 ||
    at(192) !== 80 ||
    float(284) !== 32 ||
    float(288) !== 32 ||
    float(292) !== 0 ||
    float(296) !== 0 ||
    at(308) !== 67
  )
    throw new Error('Unsupported Maker sprite: ' + name)
  const x = float(276),
    y = float(280)
  if (
    ![x, y].every((n) => Number.isInteger(n) && n >= 0 && n + 32 <= atlasWidth) ||
    float(300) !== x ||
    float(304) !== y ||
    float(316) !== x + 16 ||
    float(324) !== y + 16
  )
    throw new Error('Invalid Maker sprite rectangle: ' + name)
  return { name: name as Dropdown, texture: view.getBigInt64(start + 64, true), x, y }
}

function crop(
  pixels: Uint8Array,
  stride: number,
  x: number,
  y: number,
  width: number,
  height: number,
): MakerTexture {
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let row = 0; row < height; row++) {
    const start = ((y + height - 1 - row) * stride + x) * 4
    rgba.set(pixels.subarray(start, start + width * 4), row * width * 4)
  }
  return { width, height, rgba }
}

export async function readMakerSkin(
  assets: ByteSource,
  stream: ByteSource,
  signal?: AbortSignal,
): Promise<MakerSkin> {
  const file = await readSerializedFile(assets, signal)
  if (
    file.unityVersion !== '5.6.2f1' ||
    file.hasTypeTree ||
    !file.littleEndian ||
    file.targetPlatform !== 19
  )
    throw new Error('Unsupported Maker resource layout')
  const ranges = new Map<Texture, { range: Span; pathId: bigint }>()
  const sprites = new Map<Dropdown, NonNullable<ReturnType<typeof dropdown>>>()
  const records: SerializedObject[] = []
  for (const record of file.objects.values()) {
    const { classId, range } = record
    if ((classId !== 28 && classId !== 213) || range.length < 4 || range.length > 512) continue
    if (records.length === 4096) throw new RangeError('Too many Maker texture descriptors')
    records.push(record)
  }
  // The object table bounds this batch to 2 MiB. Keep the much larger
  // pixel stream untouched until every required descriptor has been checked.
  const metadata = await readSpans(
    assets,
    records.map((record) => record.range),
    signal,
  )
  let offset = 0
  for (const { classId, range, pathId } of records) {
    const bytes = metadata.subarray(offset, offset + range.length)
    offset += range.length
    if (classId === 213) {
      const sprite = dropdown(bytes)
      if (!sprite) continue
      if (sprites.has(sprite.name)) throw new Error('Ambiguous Maker sprite: ' + sprite.name)
      sprites.set(sprite.name, sprite)
    } else {
      const entry = descriptor(bytes, stream)
      if (!entry) continue
      if (ranges.has(entry.sprite)) throw new Error('Ambiguous Maker texture: ' + entry.sprite)
      ranges.set(entry.sprite, { range: entry.range, pathId })
    }
  }
  for (const name of Object.keys(widths)) {
    if (!ranges.has(name as Texture)) throw new Error('Missing Maker texture: ' + name)
  }
  const atlas = ranges.get(atlasName)
  if (!atlas || dropdowns.some((name) => sprites.get(name)?.texture !== atlas.pathId))
    throw new Error('Missing or mismatched Maker dropdown atlas')
  const textures = new Map<MakerSprite, MakerTexture>()
  const data = await readSpans(
    stream,
    Array.from(ranges.values(), (entry) => entry.range),
    signal,
  )
  offset = 0
  for (const [name, { range }] of ranges) {
    const pixels = data.subarray(offset, offset + range.length)
    offset += range.length
    if (name === atlasName) {
      for (const { name, x, y } of sprites.values())
        textures.set(name, crop(pixels, atlasWidth, x, y, 32, 32))
    } else {
      const width = widths[name]
      const height = name === 'separate' ? 8 : width
      textures.set(name, crop(pixels, width, 0, 0, width, height))
    }
  }
  return textures
}
