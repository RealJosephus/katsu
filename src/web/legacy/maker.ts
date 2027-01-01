import type { MakerPatternCatalog } from '../../assets/makerPatterns'
import type { MakerTexture } from '../../assets/makerTextures'
import type { GarmentPattern } from '../../formats/kk/garmentPatterns'
import type { PackageInput } from '../../assets/catalog'
import type { WardrobeRegistration } from '../../assets/wardrobeIndex'
import { assertOrigin } from '../../io/source'
import type { Asset } from '../../document/workspace'
import type { MakerLiveBindings } from '../../document/makerAssembly'
import { snapshot } from '../../io/patch'
import { run } from '../client'
export { replaceMakerCard } from '../../document/maker'
export { WardrobeIndex } from '../../assets/wardrobeIndex'
export { makerGazeRates } from '../../scene/makerGaze'
export { createMakerLight } from '../../scene/makerLight'
export { makerAnisotropy } from '../../scene/makerEyeLight'
export { initialMakerCamera, type MakerCamera } from '../../scene/makerCamera'
export { mountMakerPreview, type MakerModel } from './maker/preview'
export { mountMakerShapes } from './maker/view'
export type { MakerCamOptions } from './maker/slots'
export type { MakerBackgrounds } from './maker/display'
export type { MakerOptions } from './maker/view'
export type { MakerMessages } from '../i18n/maker'
export type { ForegroundSettings } from '../../formats/kk/foreground'

export async function loadMakerWardrobePackage(asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted()
  if (asset.format !== 'zip') throw new Error('Select a wardrobe package')
  const { pack } = await run({ kind: 'makerWardrobePackage', source: asset.source }, signal)
  signal.throwIfAborted()
  return pack
}

/** Open only the selected entry. A registration can still refer to an external
 * bundle. Such a target must not borrow a same-named local asset. */
export async function loadMakerWardrobeResource(
  asset: Asset,
  registration: WardrobeRegistration,
  usage: 'main' | 'thumbnail',
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (asset.format !== 'zip') throw new Error('Select a wardrobe package')
  const { source, inspection } = asset
  assertOrigin(source, registration.source)
  assertOrigin(source, registration.table.record)
  const target = registration.row[usage]
  const { member } = target
  if (!member) throw new Error(target.issue ?? 'Missing wardrobe member')
  assertOrigin(source, member.record)
  if (member.kind === 'image') {
    const { image } = await run({ kind: 'makerWardrobeImage', source, member }, signal)
    signal.throwIfAborted()
    return { kind: 'image' as const, image, target }
  }
  const { ordinal, offset, record } = member
  const { asset: bundle } = await run(
    { kind: 'member', source, inspection, ordinal, offset, record },
    signal,
  )
  signal.throwIfAborted()
  if (bundle.format !== 'unity') throw new Error('Expected wardrobe Unity bundle')
  return { kind: 'bundle' as const, bundle, target }
}

export async function loadMakerWardrobeTexture(
  asset: Asset,
  registration: WardrobeRegistration,
  usage: 'main' | 'thumbnail',
  compressed: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (usage === 'main' && ![430, 431].includes(registration.table.category))
    throw new Error('Expected a pattern or emblem texture')
  const resource = await loadMakerWardrobeResource(asset, registration, usage, signal)
  if (resource.kind === 'image') return resource
  const { target, bundle } = resource
  const { object } = await run(
    { kind: 'makerWardrobeTexture', source: bundle.source, name: target.asset, compressed },
    signal,
  )
  signal.throwIfAborted()
  return { kind: 'texture' as const, target, object }
}

export async function loadMakerReferences(asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted()
  const { format, source } = asset
  if (format !== 'card' && format !== 'outfit') throw new Error('Select a character or outfit')
  const { resolvers } = await run({ kind: 'makerReferences', format, source }, signal)
  signal.throwIfAborted()
  return resolvers
}

/** Inspect the saved wardrobe. Live dye and pattern overrides belong to the workspace. */
export async function loadMakerWardrobe(asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted()
  const { format, source } = asset
  if (format !== 'card' && format !== 'outfit') throw new Error('Select a character or outfit')
  const { wardrobe } = await run({ kind: 'makerWardrobe', format, source }, signal)
  signal.throwIfAborted()
  return wardrobe
}

export async function loadMakerForeground(config: File, signal: AbortSignal) {
  if (config.name !== 'system.xml') throw new Error('Select the Maker system.xml configuration')
  const { settings } = await run({ kind: 'makerForeground', source: snapshot(config) }, signal)
  signal.throwIfAborted()
  return settings
}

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
    /^BepInEx[\\/](Koikatu_PluginList\.json|plugins[\\/].*\.dll|config[\\/]MakerCam\.(?:cfg|json)|config[\\/](?:com\.bepis\.bepinex\.sliderunlocker|kokaiinum\.KKExpandMaleMaker|SliderHighlight)\.cfg)$/i.test(
      path,
    ),
  )
  const { profile } = await run({ kind: 'kkProfile', host: 'Koikatu', files }, signal)
  signal.throwIfAborted()
  return profile
}

export async function loadMakerNeck(archive: File, signal: AbortSignal) {
  if (archive.name !== 'oo_base.unity3d') throw new Error('Select the base Maker rig archive')
  const { neck } = await run({ kind: 'makerNeck', source: snapshot(archive) }, signal)
  signal.throwIfAborted()
  return neck
}

export async function loadMakerGaze(archive: File, signal: AbortSignal) {
  if (archive.name !== 'oo_base.unity3d') throw new Error('Select the base Maker rig archive')
  const { gaze } = await run({ kind: 'makerGaze', source: snapshot(archive) }, signal)
  signal.throwIfAborted()
  return gaze
}

export async function loadMakerTracking(archive: File, signal: AbortSignal) {
  if (archive.name !== 'customscenelist.unity3d')
    throw new Error('Select the base Maker menu archive')
  const { menus } = await run({ kind: 'makerTracking', source: snapshot(archive) }, signal)
  signal.throwIfAborted()
  return menus
}

export async function loadMakerPatterns(menus: File, characters: File, signal: AbortSignal) {
  if (menus.name !== 'customscenelist.unity3d' || characters.name !== '00.unity3d')
    throw new Error('Select the base Maker menu and character list archives')
  const { catalog } = await run(
    { kind: 'makerPatterns', source: snapshot(menus), characters: snapshot(characters) },
    signal,
  )
  signal.throwIfAborted()
  return catalog
}

/** The assembly resolves the archive and each exact image name together. */
export async function loadMakerTextures(
  archive: File,
  names: readonly string[],
  compressed: boolean,
  signal: AbortSignal,
) {
  const { textures } = await run(
    { kind: 'makerTextures', source: snapshot(archive), names, compressed },
    signal,
  )
  signal.throwIfAborted()
  return textures
}

/** Read selected character lists in distribution order, retaining the ordering
 * within each list. The sparse IDs are the values used by the clothing data. */
export async function loadMakerGarmentPatterns(lists: readonly File[], signal: AbortSignal) {
  signal.throwIfAborted()
  const sources = new Map<number, File>()
  for (const list of lists) {
    const match = /^(\d{2})\.unity3d$/.exec(list.name)
    if (!match || sources.has(Number(match[1])))
      throw new Error('Invalid or duplicate Maker garment pattern list')
    sources.set(Number(match[1]), list)
  }
  if (!sources.size) throw new Error('Select a Maker garment pattern list')
  const result = new Map<number, GarmentPattern>()
  for (const [distribution, list] of [...sources].sort(([a], [b]) => a - b)) {
    const { patterns } = await run(
      { kind: 'makerGarmentPatterns', distribution, source: snapshot(list) },
      signal,
    )
    signal.throwIfAborted()
    for (const [id, row] of patterns) {
      if (result.has(id)) throw new Error('Ambiguous Maker garment pattern ' + id)
      result.set(id, row)
    }
  }
  return result
}

/** Main textures and thumbnails can share an archive filename. Use the full
 * relative path from each row, and read only the requested pattern images. */
export async function loadMakerGarmentTextures(
  archives: ReadonlyMap<string, File>,
  patterns: ReadonlyMap<number, GarmentPattern>,
  ids: ReadonlySet<number>,
  kind: 'main' | 'thumbnail',
  compressed: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const groups = new Map<string, Map<number, string>>()
  const result = new Map<number, MakerTexture | null>()
  for (const id of ids) {
    const row = patterns.get(id)
    if (!row || row.id !== id) throw new Error('Missing Maker garment pattern ' + id)
    const ref = row[kind]
    if (!ref) {
      if (id !== 0 || kind !== 'main') throw new Error('Missing Maker pattern image ' + id)
      result.set(id, null)
      continue
    }
    let names = groups.get(ref.archive)
    if (!names) groups.set(ref.archive, (names = new Map()))
    names.set(id, ref.name)
  }
  for (const [path, names] of groups) {
    const file = archives.get(path)
    if (!file || file.name !== path.split('/').at(-1))
      throw new Error('Missing Maker garment pattern archive: ' + path)
    const textures = await loadMakerTextures(file, [...new Set(names.values())], compressed, signal)
    for (const [id, name] of names) result.set(id, textures.get(name)!)
  }
  signal.throwIfAborted()
  return result
}

export async function loadMakerEyes(
  archive: File,
  catalog: MakerPatternCatalog,
  compressed: boolean,
  signal: AbortSignal,
) {
  if (archive.name !== 'mt_eye_00.unity3d') throw new Error('Select the base Maker eye archive')
  const { textures } = await run(
    { kind: 'makerEyes', source: snapshot(archive), eyes: catalog.eyes, compressed },
    signal,
  )
  signal.throwIfAborted()
  return textures
}

export async function loadMakerFace(head: File, signal: AbortSignal) {
  if (head.name !== 'bo_head_00.unity3d') throw new Error('Select the base Maker head archive')
  const { face } = await run({ kind: 'makerFace', source: snapshot(head) }, signal)
  signal.throwIfAborted()
  return face
}

/** The base Maker profile uses three distinct user-selected Unity archives. */
export async function loadMakerCurves(masks: File, base: File, head: File, signal: AbortSignal) {
  if (
    masks.name !== 'customshape.unity3d' ||
    base.name !== 'oo_base.unity3d' ||
    head.name !== 'bo_head_00.unity3d'
  )
    throw new Error('Select the three base Maker shape archives')
  const { curves } = await run(
    { kind: 'makerCurves', source: snapshot(masks), base: snapshot(base), head: snapshot(head) },
    signal,
  )
  signal.throwIfAborted()
  return curves
}

/** Reuse a character assembly within the same resource library only when the
 * actual reopened bytes differ exclusively at live control locations. */
export async function sharesMakerAssembly(
  reference: Asset,
  reopened: Asset,
  signal: AbortSignal,
  live: MakerLiveBindings = {},
) {
  signal.throwIfAborted()
  if (
    reference.format !== 'card' ||
    reopened.format !== 'card' ||
    reference.makerSex === undefined ||
    reference.makerSex !== reopened.makerSex ||
    reference.version !== reopened.version ||
    (reference.source.size !== reopened.source.size && !live.garmentPatterns)
  )
    return false
  const { matches } = await run(
    {
      kind: 'makerAssembly',
      source: reference.source,
      candidate: reopened.source,
      live,
    },
    signal,
  )
  signal.throwIfAborted()
  return matches
}
