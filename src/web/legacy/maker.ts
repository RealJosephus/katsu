import { snapshot } from '../../io/patch'
import { run } from '../client'
export { mountMakerShapes } from './maker/view'
export type { MakerOptions } from './maker/view'
export type { MakerMessages } from '../i18n/maker'

/** Read only the character editor resources from the user's selected library. */
export async function loadMakerSkin(assets: File, resource: File, signal: AbortSignal) {
  if (assets.name !== 'sharedassets2.assets' || resource.name !== assets.name + '.resS')
    throw new Error('Select matching Maker player resources')
  const result = await run(
    { kind: 'makerSkin', source: snapshot(assets), resource: snapshot(resource) },
    signal,
  )
  signal.throwIfAborted()
  return result.skin
}
