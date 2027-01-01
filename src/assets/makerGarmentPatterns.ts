import { garmentPatternList, readGarmentPatterns } from '../formats/kk/garmentPatterns'
import type { ByteSource } from '../io/source'
import { readMakerScripts } from './makerScripts'
import type { UnityDecoder } from './unity'

export async function readMakerGarmentPatterns(
  source: ByteSource,
  distribution: number,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const { script } = garmentPatternList(distribution)
  const scripts = await readMakerScripts(source, [script], decode, signal)
  return readGarmentPatterns(scripts.get(script)!, distribution)
}
