import type { ByteSource } from '../io/source'
import type { UnityDecoder } from '../assets/unity'
import {
  openSerializedBundle,
  resolveBundleObject,
  type BundleObjectRef,
} from '../assets/bundleObject'
import { readPrefabScene } from './unity'

/** Revalidate the chosen export inside the archive opened by this worker. */
export async function readWardrobePrefab(
  source: ByteSource,
  name: string,
  selection: BundleObjectRef,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const { stream, file, ordinal } = await openSerializedBundle(source, decode, signal)
  try {
    if (ordinal !== selection.ordinal) throw new Error('Wardrobe prefab file changed')
    const binding = await resolveBundleObject(stream, file, name, 1, signal, selection)
    return await readPrefabScene(stream, file, binding.pathId, signal)
  } finally {
    stream.clearCache()
  }
}
