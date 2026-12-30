import type { EyePattern } from '../formats/kk/eyePatterns'
import type { ByteSource } from '../io/source'
import type { TextureDecoder } from './blocks'
import type { UnityDecoder } from './unity'
import { readMakerTextures, type MakerTexture } from './makerTextures'

export type EyeTexture = MakerTexture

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
  return readMakerTextures(source, names, decode, expand, signal, true)
}
