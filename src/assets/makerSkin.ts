import { span, type ByteSource, type Span } from '../io/source'
import { readSerializedFile } from './serialized'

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
} as const

export type MakerSprite = keyof typeof widths
export interface MakerTexture {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8ClampedArray<ArrayBuffer>
}
export type MakerSkin = ReadonlyMap<MakerSprite, MakerTexture>

const utf8 = new TextDecoder('utf-8', { fatal: true })
const streamName = 'sharedassets2.assets.resS'

/** Texture2D without a type tree, Unity 5.6.2f1 Windows player. Accept only
 * single-level streamed RGBA32 UI textures from the supplied sibling. */
function descriptor(bytes: Uint8Array, stream: ByteSource) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const length = view.getUint32(0, true)
  if (length > 64 || length + 4 > bytes.length) return
  const name = utf8.decode(bytes.subarray(4, length + 4))
  if (!Object.hasOwn(widths, name)) return
  const sprite = name as MakerSprite
  const width = widths[sprite]
  const height = sprite === 'separate' ? 8 : width
  const start = 4 + Math.ceil(length / 4) * 4
  const at = (offset: number) => view.getUint32(start + offset, true)
  const count = width * height * 4
  if (
    start + 72 + Math.ceil(streamName.length / 4) * 4 !== bytes.length ||
    at(0) !== width ||
    at(4) !== height ||
    at(8) !== count ||
    at(12) !== 4 ||
    at(16) !== 1 ||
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
  const ranges = new Map<MakerSprite, Span>()
  let count = 0
  for (const { classId, range } of file.objects.values()) {
    if (classId !== 28 || range.length < 4 || range.length > 256) continue
    if (++count > 4096) throw new RangeError('Too many Maker texture descriptors')
    const entry = descriptor(await assets.read(range.offset, range.length, signal), stream)
    if (!entry) continue
    if (ranges.has(entry.sprite)) throw new Error('Ambiguous Maker texture: ' + entry.sprite)
    ranges.set(entry.sprite, entry.range)
  }
  for (const name of Object.keys(widths)) {
    if (!ranges.has(name as MakerSprite)) throw new Error('Missing Maker texture: ' + name)
  }
  const textures = new Map<MakerSprite, MakerTexture>()
  for (const [name, range] of ranges) {
    const width = widths[name]
    const height = name === 'separate' ? 8 : width
    const pixels = await stream.read(range.offset, range.length, signal)
    const rgba = new Uint8ClampedArray(range.length)
    const stride = width * 4
    for (let row = 0; row < height; row++) {
      const start = (height - 1 - row) * stride
      rgba.set(pixels.subarray(start, start + stride), row * stride)
    }
    textures.set(name, { width, height, rgba })
  }
  return textures
}
