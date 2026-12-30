import { createDecoders, type TextureDecoder } from './blocks'
import type { UnityDecoder } from './unity'
import moduleUrl from './generated/blocks.wasm?url'

// Each worker owns its decoder arena. Raw UnityFS ranges never fetch the module.
async function instantiate() {
  const response = await fetch(moduleUrl)
  if (!response.ok)
    throw new Error('Unable to load the block decoder (HTTP ' + response.status + ').')
  return createDecoders(await response.arrayBuffer())
}

let pending: ReturnType<typeof instantiate> | undefined
function decoders() {
  return (pending ??= instantiate().catch((error) => {
    pending = undefined
    throw error
  }))
}
export const decodeUnityBlock: UnityDecoder = async (...args) => (await decoders()).block(...args)
export async function decodeTexture(...args: Parameters<TextureDecoder>) {
  return (await decoders()).texture(...args)
}
