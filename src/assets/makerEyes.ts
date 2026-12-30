import type { EyePattern } from '../formats/kk/eyePatterns'
import { maxWindow, type ByteSource } from '../io/source'
import type { TextureDecoder, TextureFormat } from './blocks'
import { readObjectFields, type ObjectFields } from './objectFields'
import { readObjectLinks } from './objectLinks'
import { readSerializedFile } from './serialized'
import { cachedUnityFile, readUnityDirectory, type UnityDecoder } from './unity'

export interface EyeTexture {
  readonly width: number
  readonly height: number
  readonly srgb: boolean
  readonly repeat: boolean
  readonly format: TextureFormat | 'rgba8'
  /** Row zero is at V=0. Only the GPU sampler applies the transfer function. */
  readonly pixels: Uint8Array<ArrayBuffer>
}

function readImage(fields: ObjectFields, name: string) {
  const width = fields.int('m_Width'),
    height = fields.int('m_Height')
  const type = fields.int('m_TextureFormat'),
    space = fields.int('m_ColorSpace')
  const wrap = fields.int('m_TextureSettings.m_WrapMode')
  const streams = fields.links.streams,
    stream = streams[0]
  if (
    width < 1 ||
    height < 1 ||
    width * height > maxWindow / 4 ||
    fields.int('m_MipCount') !== 1 ||
    fields.int('m_ImageCount') !== 1 ||
    fields.int('m_TextureDimension') !== 2 ||
    fields.int('m_TextureSettings.m_FilterMode') !== 1 ||
    (space !== 0 && space !== 1) ||
    (wrap !== 0 && wrap !== 1) ||
    (type !== 12 && type !== 25) ||
    streams.length !== 1 ||
    stream?.field !== 'm_StreamData' ||
    stream.offset !== 0n ||
    stream.size !== 0 ||
    stream.path !== ''
  )
    throw new Error('Unsupported Maker eye texture: ' + name)
  const format: TextureFormat = type === 12 ? 'bc3' : 'bc7'
  const pixels = fields.bytes('image data')
  if (
    pixels.byteLength !== fields.int('m_CompleteImageSize') ||
    pixels.byteLength !== Math.ceil(width / 4) * Math.ceil(height / 4) * 16
  )
    throw new Error('Invalid Maker eye image length: ' + name)
  return { width, height, srgb: space === 1, repeat: wrap === 0, format, pixels }
}

/** Resolve only the textures referenced by visible Maker menu rows. Avoid
 * staging unrelated images, including the separate low resolution variants. */
export async function readMakerEyes(
  source: ByteSource,
  eyes: readonly EyePattern[],
  decode: UnityDecoder,
  expand: ((...args: Parameters<TextureDecoder>) => Promise<Uint8Array<ArrayBuffer>>) | undefined,
  signal?: AbortSignal,
): Promise<ReadonlyMap<string, EyeTexture>> {
  const names = new Set<string>()
  for (const eye of eyes) {
    for (const ref of [eye.overlay, eye.special?.texture]) {
      if (!ref) continue
      if (ref.archive !== 'chara/mt_eye_00.unity3d')
        throw new Error('Unsupported Maker eye archive: ' + ref.archive)
      names.add(ref.name)
    }
  }
  if (!names.size || names.size > 66) throw new Error('Invalid Maker eye texture list')
  const tree = await readUnityDirectory(source, decode, signal)
  const files = tree.files.filter((f) => (f.flags & 4) !== 0)
  if (files.length !== 1) throw new Error('Expected one serialized Maker eye file')
  const stream = cachedUnityFile(source, tree, files[0]!.ordinal, decode)
  const textures = new Map<string, EyeTexture>()
  try {
    const file = await readSerializedFile(stream, signal)
    let budget = maxWindow
    for (const { classId, pathId } of file.objects.values()) {
      if (classId !== 28) continue
      const { name } = await readObjectLinks(stream, file, pathId, signal)
      if (!name || !names.has(name)) continue
      if (textures.has(name)) throw new Error('Ambiguous Maker eye texture: ' + name)
      const image = readImage(await readObjectFields(stream, file, pathId, signal), name)
      budget -= image.width * image.height * 4
      if (budget < 0) throw new RangeError('Oversized Maker eye texture set')
      if (expand) {
        const pixels = await expand(image.format, image.pixels, image.width, image.height)
        if (pixels.byteLength !== image.width * image.height * 4)
          throw new RangeError('Invalid expanded texture length')
        textures.set(name, { ...image, format: 'rgba8', pixels })
      } else {
        if (image.width % 4 || image.height % 4)
          throw new Error('Unaligned compressed Maker eye texture: ' + name)
        textures.set(name, image)
      }
    }
    for (const name of names)
      if (!textures.has(name)) throw new Error('Missing Maker eye texture: ' + name)
    signal?.throwIfAborted()
    return textures
  } finally {
    stream.clearCache()
  }
}
