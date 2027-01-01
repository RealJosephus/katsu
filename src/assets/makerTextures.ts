import { assertOrigin, maxWindow, type ByteSource } from '../io/source'
import type { TextureDecoder, TextureFormat } from './blocks'
import { resolveBundleObject } from './bundleObject'
import { readObjectFields, type ObjectFields } from './objectFields'
import { readObjectLinks } from './objectLinks'
import { readSerializedFile } from './serialized'
import { cachedUnityFile, readUnityDirectory, type UnityDecoder } from './unity'

export interface MakerTexture {
  readonly width: number
  readonly height: number
  readonly srgb: boolean
  readonly repeat: boolean
  readonly format: TextureFormat | 'rgba8'
  /** Levels are contiguous, largest first, with V=0 at the first row. */
  readonly pixels: Uint8Array<ArrayBuffer>
  readonly mipCount?: number
  /** Blend adjacent mip levels even without anisotropic filtering. */
  readonly trilinear?: boolean
  /** Source setting. Zero prevents forced anisotropic filtering. */
  readonly anisotropy?: number
}

export interface MakerTextureMap {
  readonly image: MakerTexture
  readonly scaleOffset: readonly [number, number, number, number]
}

type Expand = (...args: Parameters<TextureDecoder>) => Promise<Uint8Array<ArrayBuffer>>

type StorageFormat = MakerTexture['format'] | 'rgb24' | 'argb32'
const formats: Readonly<Partial<Record<number, StorageFormat>>> = {
  3: 'rgb24',
  4: 'rgba8',
  5: 'argb32',
  10: 'bc1',
  12: 'bc3',
  25: 'bc7',
}

/** Even a single texel at the tail of a BC chain occupies an entire block. */
export function makerMipLayout(
  width: number,
  height: number,
  count: number,
  format: StorageFormat = 'bc7',
) {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > maxWindow / 4 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 1 + Math.floor(Math.log2(Math.max(width, height)))
  )
    throw new RangeError('Invalid Maker texture dimensions or level count')
  const stride = format === 'rgb24' ? 3 : format === 'rgba8' || format === 'argb32' ? 4 : 0
  const levels = []
  let texels = 0,
    bytes = 0
  for (let mipLevel = 0; mipLevel < count; ++mipLevel) {
    const row = stride ? width * stride : Math.ceil(width / 4) * (format === 'bc1' ? 8 : 16)
    const length = row * (stride ? height : Math.ceil(height / 4))
    levels.push({ mipLevel, width, height, row, length, offset: bytes, texel: texels })
    bytes += length
    texels += width * height
    width = Math.max(1, Math.floor(width / 2))
    height = Math.max(1, Math.floor(height / 2))
  }
  if (texels * 4 > maxWindow || bytes > maxWindow) throw new RangeError('Oversized Maker mip chain')
  return { levels, bytes, texels }
}

function readImage(fields: ObjectFields, name: string, usage: 'maker' | 'eyes' | 'wardrobe') {
  const singleBC = usage === 'eyes'
  const width = fields.int('m_Width'),
    height = fields.int('m_Height')
  const format = formats[fields.int('m_TextureFormat')],
    space = fields.int('m_ColorSpace')
  const storedCount = fields.int('m_MipCount')
  const mipCount = usage === 'wardrobe' && storedCount === 0 ? 1 : storedCount
  const filter = fields.int('m_TextureSettings.m_FilterMode')
  const anisotropy = fields.int('m_TextureSettings.m_Aniso')
  const wrap = fields.int('m_TextureSettings.m_WrapMode')
  const streams = fields.links.streams,
    stream = streams[0]
  if (
    !format ||
    (singleBC && (mipCount !== 1 || (format !== 'bc3' && format !== 'bc7'))) ||
    fields.int('m_ImageCount') !== 1 ||
    fields.int('m_TextureDimension') !== 2 ||
    (filter !== 1 && (singleBC || filter !== 2)) ||
    anisotropy < 0 ||
    anisotropy > 16 ||
    (mipCount > 1 &&
      (fields.float('m_TextureSettings.m_MipBias') !== 0 ||
        (anisotropy !== 1 && !(usage === 'wardrobe' && anisotropy === 0)))) ||
    (space !== 0 && space !== 1) ||
    (wrap !== 0 && wrap !== 1) ||
    streams.length !== 1 ||
    stream?.field !== 'm_StreamData' ||
    stream.offset !== 0n ||
    stream.size !== 0 ||
    stream.path !== ''
  )
    throw new Error('Unsupported Maker texture: ' + name)
  const layout = makerMipLayout(width, height, mipCount, format)
  const range = fields.binary
  if (!range || range.length !== fields.int('m_CompleteImageSize'))
    throw new Error('Invalid Maker image length: ' + name)
  const extra = range.length - layout.bytes
  if (
    extra &&
    !(
      usage === 'wardrobe' &&
      storedCount === 1 &&
      ((format === 'rgb24' && extra === 2) ||
        ((format === 'rgb24' || format === 'argb32') && extra === 26))
    )
  )
    throw new Error('Invalid Maker image length: ' + name)
  const info = {
    width,
    height,
    srgb: space === 1,
    repeat: wrap === 0,
    mipCount,
    anisotropy,
    trilinear: filter === 2,
  }
  return { info, format, layout, range, storedCount } as const
}

// Some exporters byte-swapped an entire TGA, including its footer, in pixel
// groups. Do not ignore arbitrary trailing data of the same length.
function checkImageSuffix(bytes: Uint8Array, stride: number) {
  if (bytes.length === 2 && bytes.every((b) => b === 0)) return
  if (bytes.length === 26) {
    const footer = new Uint8Array(bytes)
    for (let i = 0; i < 24; i += stride) footer.subarray(i, i + stride).reverse()
    if (
      footer.subarray(0, 8).every((b) => b === 0) &&
      new TextDecoder().decode(footer.subarray(8)) === 'TRUEVISION-XFILE.\0'
    )
      return
  }
  throw new Error('Invalid Maker image suffix')
}

async function unpack(
  image: ReturnType<typeof readImage>,
  pixels: Uint8Array<ArrayBuffer>,
  expand?: Expand,
  signal?: AbortSignal,
): Promise<MakerTexture> {
  const { info, format, layout } = image
  if (pixels.length !== layout.bytes) {
    checkImageSuffix(pixels.subarray(layout.bytes), format === 'rgb24' ? 3 : 4)
    pixels = pixels.subarray(0, layout.bytes)
  }
  // Embedded RGBA32 is already in upload order, including color under
  // zero alpha and all artist-supplied levels. Never pass it through a canvas.
  if (format === 'rgba8') return { ...info, format, pixels }
  if (format === 'argb32') {
    const rgba = new Uint8Array(layout.bytes)
    for (let i = 0; i < pixels.length; i += 4) {
      rgba[i] = pixels[i + 1]!
      rgba[i + 1] = pixels[i + 2]!
      rgba[i + 2] = pixels[i + 3]!
      rgba[i + 3] = pixels[i]!
    }
    return { ...info, format: 'rgba8', pixels: rgba }
  }
  if (format === 'rgb24') {
    const rgba = new Uint8Array(layout.texels * 4)
    for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
      rgba[j] = pixels[i]!
      rgba[j + 1] = pixels[i + 1]!
      rgba[j + 2] = pixels[i + 2]!
      rgba[j + 3] = 255
    }
    return { ...info, format: 'rgba8', pixels: rgba }
  }
  if (!expand) {
    if (info.width % 4 || info.height % 4) throw new Error('Unaligned compressed Maker texture')
    return { ...info, format, pixels }
  }
  const all = info.mipCount > 1 ? new Uint8Array(layout.texels * 4) : undefined
  for (const { width, height, offset, length, texel } of layout.levels) {
    signal?.throwIfAborted()
    const level = await expand(format, pixels.subarray(offset, offset + length), width, height)
    if (level.byteLength !== width * height * 4)
      throw new RangeError('Invalid expanded texture length')
    if (!all) return { ...info, format: 'rgba8', pixels: level }
    all.set(level, texel * 4)
  }
  return { ...info, format: 'rgba8', pixels: all! }
}

async function textureFile(source: ByteSource, decode: UnityDecoder, signal?: AbortSignal) {
  const tree = await readUnityDirectory(source, decode, signal)
  const files = tree.files.filter((f) => (f.flags & 4) !== 0)
  if (files.length !== 1) throw new Error('Expected one serialized Maker texture file')
  const stream = cachedUnityFile(source, tree, files[0]!.ordinal, decode)
  try {
    return { stream, file: await readSerializedFile(stream, signal) }
  } catch (error) {
    stream.clearCache()
    throw error
  }
}

async function pixelsFor(
  stream: ByteSource,
  name: string,
  image: ReturnType<typeof readImage>,
  expand: Expand | undefined,
  signal?: AbortSignal,
) {
  assertOrigin(stream, image.range)
  const pixels = await stream.read(image.range.offset, image.range.length, signal)
  if (pixels.length !== image.range.length)
    throw new RangeError('Incomplete Maker texture: ' + name)
  assertOrigin(stream, image.range)
  return unpack(image, pixels, expand, signal)
}

/** Match by AssetBundle export. Report the serialized mip count separately
 * from the usable levels, and never synthesize an absent compressed tail. */
export async function readWardrobeTexture(
  source: ByteSource,
  name: string,
  decode: UnityDecoder,
  expand: Expand,
  compressed: boolean,
  signal?: AbortSignal,
) {
  const { stream, file } = await textureFile(source, decode, signal)
  try {
    const binding = await resolveBundleObject(stream, file, name, 28, signal)
    const fields = await readObjectFields(stream, file, binding.pathId, signal, 'image data')
    const image = readImage(fields, name, 'wardrobe')
    const aligned = image.info.width % 4 === 0 && image.info.height % 4 === 0
    const texture = await pixelsFor(
      stream,
      name,
      image,
      compressed && aligned ? undefined : expand,
      signal,
    )
    signal?.throwIfAborted()
    return { ...binding, objectName: fields.links.name, storedMipCount: image.storedCount, texture }
  } finally {
    stream.clearCache()
  }
}

/** Resolve exact names in one selected archive. Do not mix high and low
 * variants or reconstruct smaller levels from the top image. */
export async function readMakerTextures(
  source: ByteSource,
  names: ReadonlySet<string>,
  decode: UnityDecoder,
  expand: Expand | undefined,
  signal?: AbortSignal,
  singleBC = false,
): Promise<ReadonlyMap<string, MakerTexture>> {
  if (!names.size || names.size > 66 || names.has('')) throw new Error('Invalid Maker texture list')
  const { stream, file } = await textureFile(source, decode, signal)
  const textures = new Map<string, MakerTexture>()
  try {
    let budget = maxWindow
    for (const { classId, pathId } of file.objects.values()) {
      if (classId !== 28) continue
      const { name } = await readObjectLinks(stream, file, pathId, signal)
      if (!name || !names.has(name)) continue
      if (textures.has(name)) throw new Error('Ambiguous Maker texture: ' + name)
      const image = readImage(
        await readObjectFields(stream, file, pathId, signal, 'image data'),
        name,
        singleBC ? 'eyes' : 'maker',
      )
      budget -= Math.max(image.layout.texels * 4, image.range.length)
      if (budget < 0) throw new RangeError('Oversized Maker texture set')
      textures.set(name, await pixelsFor(stream, name, image, expand, signal))
    }
    for (const name of names)
      if (!textures.has(name)) throw new Error('Missing Maker texture: ' + name)
    signal?.throwIfAborted()
    return textures
  } finally {
    stream.clearCache()
  }
}
