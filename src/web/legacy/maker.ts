import type { PackageInput } from '../../assets/catalog'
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

/** Explicitly select a host profile. Stock Maker does not consult the user's
 * plugin list. Any unresolved entries are returned with the loaded profile. */
export async function loadMakerProfile(inputs: readonly PackageInput[], signal: AbortSignal) {
  signal.throwIfAborted()
  const files = inputs.filter(({ path }) =>
    /^BepInEx[\\/](Koikatu_PluginList\.json|plugins[\\/].*\.dll|config[\\/](?:com\.bepis\.bepinex\.sliderunlocker|kokaiinum\.KKExpandMaleMaker)\.cfg)$/i.test(
      path,
    ),
  )
  const { profile } = await run({ kind: 'kkProfile', host: 'Koikatu', files }, signal)
  signal.throwIfAborted()
  return profile
}
