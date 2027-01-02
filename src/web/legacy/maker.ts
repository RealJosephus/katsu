import type { MakerPatternCatalog } from '../../assets/makerPatterns'
import type { MakerHeadSelection } from '../../scene/makerHead'
import type { MakerTexture } from '../../assets/makerTextures'
import { selectBodyLayers, type BodyLayerLists } from '../../formats/kk/bodyLayers'
import {
  selectFaceLayers,
  selectIrisLayers,
  selectMakeupLayers,
  type FaceLayerLists,
} from '../../formats/kk/faceLayers'
import type { GarmentPattern } from '../../formats/kk/garmentPatterns'
import type {
  AppearanceLists,
  AppearanceResource,
  DetailChoice,
  HeadChoice,
} from '../../formats/kk/appearance'
import type { MakerSkinDetails } from './maker/skinDetails'
import type { PackageInput } from '../../assets/catalog'
import { changes, type Asset, type Edit, type Workspace } from '../../document/workspace'
import { makerPresets } from '../../document/maker'
import type { MakerLiveBindings } from '../../document/makerAssembly'
import { snapshot } from '../../io/patch'
import { run } from '../client'
import { makerMessages } from '../i18n/maker'
import { linearMakerChannel } from '../../scene/makerColor'
export { makerBustStatus, makerDynamicState, replaceMakerCard } from '../../document/maker'
export {
  makerLoadedBustMask,
  makerBustAfterEdit,
  type MakerBustMask,
} from '../../scene/makerBustShape'
export {
  createMakerWardrobeSources,
  loadMakerWardrobe,
  loadMakerReferences,
  loadMakerWardrobePackage,
  loadMakerWardrobeResource,
  loadMakerWardrobeTexture,
} from './maker/wardrobe'
export { WardrobeIndex } from '../../assets/wardrobeIndex'
export { createMakerBoneList, type MakerBoneList } from '../../scene/wardrobeBones'
export { mountMakerHead } from '../../scene/makerHeadMount'
export { bindMakerBodySkin } from '../../scene/makerBodySkin'
export type { MakerSkeleton } from '../../scene/makerSkeleton'
export {
  makerDynamicProfiles,
  type MakerDynamicControls,
  type MakerDynamicProfiles,
} from '../../scene/makerDynamicProfiles'
export type { MakerIdle } from '../../assets/makerIdle'
export { bindMakerBodyIk, type MakerIkReach } from '../../scene/makerBodyIk'
export { bindMakerBodyDynamics, type MakerDynamicsState } from '../../scene/makerBodyDynamics'
export type { MakerPoseTime } from '../../scene/makerPose'
export {
  createMakerPlayback,
  type MakerPlaybackInput,
  type MakerPlaybackStep,
} from '../../scene/makerPlayback'
export {
  advanceMakerIdle,
  bindMakerIdle,
  type MakerIdleStep,
  type MakerIdleTime,
} from '../../scene/makerIdle'
export { bindMakerFaceLines } from '../../scene/makerFaceLines'
export { makerFaceSource } from '../../scene/makerFaceBase'
export { makerBodySource } from '../../scene/makerBodyBase'
export { bindMakerHeadSkin } from '../../scene/makerHeadSkin'
export { bindMakerSclera, makerScleraSource } from '../../scene/makerSclera'
export { bindMakerIrises } from '../../scene/makerHeadIrises'
export { makerIrisSource } from '../../scene/makerIrisBase'
export { bindMakerSpecialEyes } from '../../scene/makerSpecialEyes'
export { bindMakerTears } from '../../scene/makerTears'
export { bindMakerHeadMouth } from '../../scene/makerHeadMouth'
export { accessoryReferences } from '../../formats/kk/wardrobeParent'
export type { WardrobeMount } from '../../scene/wardrobeMount'
export {
  wardrobeVisibility,
  type WardrobeStatus,
  type WardrobeFrame,
} from '../../scene/wardrobeVisibility'
export type { WardrobeLayer, WardrobeActivity } from '../../scene/wardrobeLayer'
export type { WardrobeMaskBinding } from '../../scene/wardrobeMasks'
export type { WardrobeMask } from '../../formats/kk/wardrobeGarment'
export {
  accessoryStates,
  wardrobeStates,
  type GarmentChange,
  type AccessoryChange,
} from '../../scene/wardrobeState'
export { wardrobeLocalBounds, wardrobeWorldBounds } from '../../scene/wardrobeBounds'
export { makerGazeRates } from '../../scene/makerGaze'
export { createMakerLight } from '../../scene/makerLight'
export { makerAnisotropy } from '../../scene/makerEyeLight'
export { initialMakerCamera, type MakerCamera } from '../../scene/makerCamera'
export { mountMakerPreview, type MakerModel } from './maker/preview'
export { mountMakerShapes } from './maker/view'
export { initialMakerSelection } from './maker/pages'
export type { MakerCamOptions } from './maker/slots'
export type { MakerBackgrounds } from './maker/display'
export type { MakerOptions } from './maker/view'
export type { MakerMessages } from '../i18n/maker'
export type { MakerSkinDetails } from './maker/skinDetails'
export type {
  AppearanceLists,
  AppearanceResource,
  HeadChoice,
  DetailChoice,
} from '../../formats/kk/appearance'
export type { ForegroundSettings } from '../../formats/kk/foreground'
export type { AccessorySettings } from '../../formats/kk/wardrobeDetail'
export type { WardrobeOptions } from '../../assets/wardrobeSources'

function makerScene(scene: File) {
  if (scene.name !== 'level2') throw new Error('Select the Maker scene from the player data')
  return snapshot(scene)
}

export async function loadMakerAmbient(scene: File, signal: AbortSignal) {
  const { sky } = await run({ kind: 'makerAmbient', source: makerScene(scene) }, signal)
  signal.throwIfAborted()
  const color = [
    linearMakerChannel(sky[0]),
    linearMakerChannel(sky[1]),
    linearMakerChannel(sky[2]),
  ] as const
  if (!color.every(Number.isFinite)) throw new Error('Invalid linear Maker ambient color')
  return color
}

export async function loadMakerMessages(scene: File, signal: AbortSignal) {
  const { captions } = await run({ kind: 'makerCaptions', source: makerScene(scene) }, signal)
  signal.throwIfAborted()
  return makerMessages(captions)
}

export async function loadMakerPreset(archive: File, sex: 0 | 1, signal: AbortSignal) {
  if (archive.name !== makerPresets[sex].archive)
    throw new Error('Select the matching Maker preset archive')
  const { preset } = await run({ kind: 'makerPreset', source: snapshot(archive), sex }, signal)
  signal.throwIfAborted()
  return preset
}

export async function loadMakerBodyLayerLists(base: File, additional: File, signal: AbortSignal) {
  if (base.name !== '00.unity3d' || additional.name !== '50.unity3d')
    throw new Error('Select the base and additional Maker character lists')
  const { catalog } = await run(
    { kind: 'makerBodyLayers', source: snapshot(base), additional: snapshot(additional) },
    signal,
  )
  signal.throwIfAborted()
  return catalog
}

export async function loadMakerFaceLayerLists(base: File, additional: File, signal: AbortSignal) {
  if (base.name !== '00.unity3d' || additional.name !== '50.unity3d')
    throw new Error('Select the base and additional Maker character lists')
  const { catalog } = await run(
    { kind: 'makerFaceLayers', source: snapshot(base), additional: snapshot(additional) },
    signal,
  )
  signal.throwIfAborted()
  return catalog
}

export async function loadMakerAppearanceLists(base: File, additional: File, signal: AbortSignal) {
  if (base.name !== '00.unity3d' || additional.name !== '50.unity3d')
    throw new Error('Select the base and additional Maker character lists')
  const { catalog } = await run(
    { kind: 'makerAppearance', source: snapshot(base), additional: snapshot(additional) },
    signal,
  )
  signal.throwIfAborted()
  return catalog
}

function captureFaceEdit(workspace: Workspace, signal: AbortSignal, operation: string) {
  signal.throwIfAborted()
  const item = workspace.selected
  if (workspace.preview || item?.asset.format !== 'card')
    throw new Error('Select a committed Maker character')
  const intent = workspace.capture()
  function check() {
    signal.throwIfAborted()
    if (workspace.preview || !workspace.accepts(intent))
      throw new Error('The active Maker character changed during ' + operation)
  }
  const stage = (asset: Asset, writes: readonly Edit[], changed: boolean) => {
    check()
    const replacement = changed ? workspace.prepareReplacement(asset, intent, writes) : undefined
    const selected = replacement?.selected ?? item
    return {
      asset,
      writes: selected.writes,
      changed,
      selection: { selected, preview: undefined },
      check,
      commit() {
        check()
        replacement?.commit()
      },
    }
  }
  return { item, stage, check }
}

export interface MakerHeadMaterials {
  readonly dependencies: readonly File[]
  readonly compressed: boolean
}

/** Stage the new card and the matching rig together. The owner can resolve
 * the remaining surfaces before replacing a live assembly in one command. */
export async function prepareMakerHeadChange(
  workspace: Workspace,
  masks: File,
  archive: File,
  selection: MakerHeadSelection,
  signal: AbortSignal,
  materials?: MakerHeadMaterials,
) {
  const { item, stage, check } = captureFaceEdit(workspace, signal, 'head change')
  const rig = await loadMakerHeadRig(masks, archive, selection, signal, materials)
  check()
  const result = await run(
    {
      kind: 'makerHeadChange',
      source: item.asset.source,
      name: item.asset.name,
      head: rig.id,
    },
    signal,
  )
  const asset = result.changed ? result.asset : item.asset
  return {
    ...stage(asset, item.writes, result.changed),
    rig,
    previous: result.previous,
  }
}

/** Stage a full face replacement so the owner can resolve the new materials
 * before committing. Keep unrelated writes in their original command order. */
export async function prepareMakerFaceReset(
  workspace: Workspace,
  list: File,
  archive: File,
  signal: AbortSignal,
) {
  if (list.name !== '50.unity3d' || archive.name !== 'face_preset_50.unity3d')
    throw new Error('Select the matching Maker face preset list and archive')
  const { item, stage } = captureFaceEdit(workspace, signal, 'face reset')
  const result = await run(
    {
      kind: 'makerFaceReset',
      source: item.asset.source,
      name: item.asset.name,
      list: snapshot(list),
      archive: snapshot(archive),
    },
    signal,
  )
  const face = new Set(result.resetFields)
  const changed = result.changed || changes(item).some(({ field }) => face.has(field))
  const writes = item.writes.filter(({ field }) => !face.has(field))
  const asset = result.changed ? result.asset : item.asset
  return { ...stage(asset, writes, changed), head: result.head }
}

export function prepareMakerHeadView(workspace: Workspace, signal: AbortSignal) {
  const { item, stage } = captureFaceEdit(workspace, signal, 'head assembly')
  return stage(item.asset, item.writes, false)
}

export async function loadMakerHeadState(asset: Asset, config: File, signal: AbortSignal) {
  if (asset.format !== 'card') throw new Error('Expected a Maker character')
  if (config.name !== 'system.xml') throw new Error('Select the Maker system.xml configuration')
  const { state } = await run(
    { kind: 'makerHeadState', source: asset.source, config: snapshot(config) },
    signal,
  )
  signal.throwIfAborted()
  return state
}

export async function loadMakerAccessorySettings(config: File, signal: AbortSignal) {
  if (config.name !== 'system.xml') throw new Error('Select the Maker system.xml configuration')
  const { settings } = await run(
    { kind: 'makerAccessorySettings', source: snapshot(config) },
    signal,
  )
  signal.throwIfAborted()
  return settings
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
    /^BepInEx[\\/](Koikatu_PluginList\.json|plugins[\\/].*\.dll|config[\\/]MakerCam\.(?:cfg|json)|config[\\/](?:com\.bepis\.bepinex\.sliderunlocker|com\.deathweasel\.bepinex\.forcehighpoly|kokaiinum\.KKExpandMaleMaker|SliderHighlight)\.cfg)$/i.test(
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

export async function loadMakerDetailTitles(menus: File, signal: AbortSignal) {
  if (menus.name !== 'customscenelist.unity3d')
    throw new Error('Select the base Maker menu archive')
  const { titles } = await run({ kind: 'makerDetailTitles', source: snapshot(menus) }, signal)
  signal.throwIfAborted()
  return titles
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
  sampling?: 'kkMask',
) {
  const { textures } = await run(
    {
      kind: 'makerTextures',
      source: snapshot(archive),
      names,
      compressed,
      ...(sampling && { sampling }),
    },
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

/** Resolve only the requested thumbnails or material layers. Keep the full
 * archive path, since thumbnail bundles can have the same basename. */
async function loadImages<Key>(
  archives: ReadonlyMap<string, File>,
  refs: ReadonlyMap<Key, AppearanceResource>,
  compressed: boolean,
  signal: AbortSignal,
  kind: string,
  sampling?: 'kkMask',
) {
  const groups = new Map<string, Map<Key, string>>()
  const result = new Map<Key, MakerTexture>()
  for (const [key, ref] of refs) {
    let names = groups.get(ref.archive)
    if (!names) groups.set(ref.archive, (names = new Map()))
    names.set(key, ref.name)
  }
  for (const [path, names] of groups) {
    const file = archives.get(path)
    if (!file || file.name !== path.split('/').at(-1))
      throw new Error('Missing Maker ' + kind + ' archive: ' + path)
    const textures = await loadMakerTextures(
      file,
      [...new Set(names.values())],
      compressed,
      signal,
      sampling,
    )
    for (const [key, name] of names) result.set(key, textures.get(name)!)
  }
  signal.throwIfAborted()
  return result
}

export async function loadMakerAppearanceImages(
  archives: ReadonlyMap<string, File>,
  refs: readonly AppearanceResource[],
  compressed: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  return loadImages(
    archives,
    new Map(refs.map((ref) => [ref, ref])),
    compressed,
    signal,
    'appearance',
  )
}

/** Reuse the compositor across head changes. Only the main image and
 * color mask come from the selected head's bundle. */
export async function loadMakerFaceTemplate(
  archive: File,
  compressed: boolean,
  signal: AbortSignal,
) {
  const { template } = await run(
    { kind: 'makerFaceTemplate', source: snapshot(archive), compressed },
    signal,
  )
  signal.throwIfAborted()
  return template
}

export async function loadMakerBodyTemplate(
  archive: File,
  compressed: boolean,
  signal: AbortSignal,
) {
  const { template } = await run(
    { kind: 'makerBodyTemplate', source: snapshot(archive), compressed },
    signal,
  )
  signal.throwIfAborted()
  return template
}

/** Both high-poly profiles share the base image. The color mask follows
 * the body profile independently of the selected head. */
export async function loadMakerBodyBase(
  archive: File,
  sex: number,
  compressed: boolean,
  signal: AbortSignal,
) {
  if (sex !== 0 && sex !== 1) throw new Error('Unsupported Maker body base')
  const main = 'cf_body_00_t'
  const mask = sex === 1 ? 'cf_body_00_mc' : 'cm_body_00_mc'
  const images = await loadMakerTextures(archive, [main, mask], compressed, signal)
  return { sex, main: images.get(main)!, mask: images.get(mask)! }
}

export async function loadMakerBodyLayers(
  asset: Asset,
  lists: BodyLayerLists,
  archives: ReadonlyMap<string, File>,
  compressed: boolean,
  signal: AbortSignal,
) {
  if (asset.format !== 'card') throw new Error('Expected a Maker character')
  const { body } = await run({ kind: 'makerBodyAppearance', source: asset.source }, signal)
  if (body.sex !== asset.makerSex) throw new Error('Mismatched Maker body selection')
  const { layouts, first, second, tan, nipple, underhair } = selectBodyLayers(lists, body)
  const selected = [first, second, tan].filter((ref) => ref !== null)
  const maps = await loadImages(
    archives,
    new Map(selected.map((ref) => [ref, ref])),
    compressed,
    signal,
    'body paint',
    'kkMask',
  )
  const overlays = await loadMakerAppearanceImages(
    archives,
    underhair ? [nipple, underhair] : [nipple],
    compressed,
    signal,
  )
  return {
    body,
    layouts,
    textures: {
      tan: tan && maps.get(tan)!,
      paints: [first && maps.get(first)!, second && maps.get(second)!] as const,
      nipple: overlays.get(nipple)!,
      underhair: underhair && overlays.get(underhair)!,
    },
  }
}

export async function loadMakerHeadBase(
  { id, main, mask }: HeadChoice,
  archives: ReadonlyMap<string, File>,
  compressed: boolean,
  signal: AbortSignal,
) {
  const images = await loadMakerAppearanceImages(archives, [main, mask], compressed, signal)
  return { id, main: images.get(main)!, mask: images.get(mask)! }
}

/** Resolve the current outfit and face together, including both independent
 * paint slots. An empty row clears a texture without requesting a bundle. */
export async function loadMakerFaceMakeup(
  asset: Asset,
  lists: FaceLayerLists,
  archives: ReadonlyMap<string, File>,
  compressed: boolean,
  signal: AbortSignal,
) {
  if (asset.format !== 'card') throw new Error('Expected a Maker character')
  const { makeup } = await run({ kind: 'makerFaceMakeup', source: asset.source }, signal)
  const { first, second, ...refs } = selectMakeupLayers(lists, makeup)
  const images = await loadMakerAppearanceImages(
    archives,
    Object.values(refs).filter((ref) => ref !== null),
    compressed,
    signal,
  )
  const get = (ref: AppearanceResource | null) => (ref ? images.get(ref)! : null)
  // The paint compositor uses both the color and alpha palettes of BC3.
  const selected = [first, second].filter((ref) => ref !== null)
  const paints = await loadImages(
    archives,
    new Map(selected.map((ref) => [ref, ref])),
    compressed,
    signal,
    'face paint',
    'kkMask',
  )
  return {
    makeup,
    textures: {
      eyeshadow: get(refs.eyeshadow),
      cheek: get(refs.cheek),
      lip: get(refs.lip),
      lipLine: get(refs.lipLine),
      mole: get(refs.mole),
      paints: [first && paints.get(first)!, second && paints.get(second)!] as const,
    },
  }
}

/** Read from the staged card. Face reset can change all selected layers
 * even if it leaves the head ID untouched. */
export async function loadMakerFaceLayers(
  asset: Asset,
  lists: FaceLayerLists,
  archives: ReadonlyMap<string, File>,
  compressed: boolean,
  signal: AbortSignal,
) {
  if (asset.format !== 'card') throw new Error('Expected a Maker character')
  const { features } = await run({ kind: 'makerFaceFeatures', source: asset.source }, signal)
  const { sclera, ...refs } = selectFaceLayers(lists, features)
  const iris = selectIrisLayers(lists, features)
  const images = await loadMakerAppearanceImages(
    archives,
    [...Object.values(refs).filter((ref) => ref !== null), iris.upper, iris.lower],
    compressed,
    signal,
  )
  // The compositors sample red as a scalar. A single BC palette step
  // near white can change the complementary tint by several levels.
  const masks = await loadImages(
    archives,
    new Map([
      ['sclera', sclera],
      ['left', iris.left.main],
      ['right', iris.right.main],
      ['leftGradient', iris.left.gradient],
      ['rightGradient', iris.right.gradient],
    ]),
    compressed,
    signal,
    'eye mask',
    'kkMask',
  )
  signal.throwIfAborted()
  return {
    features,
    iris: {
      left: { main: masks.get('left')!, gradient: masks.get('leftGradient')! },
      right: { main: masks.get('right')!, gradient: masks.get('rightGradient')! },
      upper: images.get(iris.upper)!,
      lower: images.get(iris.lower)!,
    },
    textures: {
      eyebrow: images.get(refs.eyebrow)!,
      nose: refs.nose ? images.get(refs.nose)! : null,
      upper: images.get(refs.upper)!,
      shadow: images.get(refs.shadow)!,
      lower: images.get(refs.lower)!,
      sclera: masks.get('sclera')!,
    },
  }
}

/** The UI needs decoded thumbnails even when the device accepts native BC textures. */
export async function loadMakerSkinDetails(
  lists: Pick<AppearanceLists, 'face' | 'body'>,
  archives: ReadonlyMap<string, File>,
  compressed: boolean,
  signal: AbortSignal,
): Promise<MakerSkinDetails> {
  const rows = [...lists.face.values(), ...lists.body.values()]
  const thumbnails = await loadMakerAppearanceImages(
    archives,
    rows.map((row) => row.thumbnail),
    false,
    signal,
  )
  const images = await loadMakerAppearanceImages(
    archives,
    rows.flatMap(({ maps }) => (maps ? [maps.normal, maps.line] : [])),
    compressed,
    signal,
  )
  function resolve(list: ReadonlyMap<number, DetailChoice>) {
    return new Map(
      Array.from(list, ([id, { label, thumbnail, maps }]) => [
        id,
        {
          id,
          label,
          thumbnail: thumbnails.get(thumbnail)!,
          maps: maps ? { normal: images.get(maps.normal)!, line: images.get(maps.line)! } : null,
        },
      ]),
    )
  }
  return { face: resolve(lists.face), body: resolve(lists.body) }
}

export async function loadMakerGarmentTextures(
  archives: ReadonlyMap<string, File>,
  patterns: ReadonlyMap<number, GarmentPattern>,
  ids: ReadonlySet<number>,
  kind: 'main' | 'thumbnail',
  compressed: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const refs = new Map<number, AppearanceResource>()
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
    refs.set(id, ref)
  }
  const textures = await loadImages(archives, refs, compressed, signal, 'garment pattern')
  for (const [id, image] of textures) result.set(id, image)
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

export async function loadMakerIdle(base: File, poses: File, signal: AbortSignal) {
  if (base.name !== 'oo_base.unity3d' || poses.name !== 'custompose.unity3d')
    throw new Error('Select the Maker base and pose archives')
  const { idle } = await run(
    { kind: 'makerIdle', source: snapshot(base), poses: snapshot(poses) },
    signal,
  )
  signal.throwIfAborted()
  return idle
}

export async function loadMakerSkeleton(base: File, signal: AbortSignal) {
  if (base.name !== 'oo_base.unity3d') throw new Error('Select the Maker base archive')
  const { skeleton } = await run({ kind: 'makerSkeleton', source: snapshot(base) }, signal)
  signal.throwIfAborted()
  return skeleton
}

export async function loadMakerBodyRig(
  base: File,
  sex: 0 | 1,
  compressed: boolean,
  signal: AbortSignal,
  dependencies?: readonly File[],
) {
  if (base.name !== 'oo_base.unity3d') throw new Error('Select the Maker base archive')
  const { tongue, skin } = await run(
    {
      kind: 'makerBodyTongue',
      source: snapshot(base),
      sex,
      compressed,
      includeSkin: true,
      ...(dependencies && { dependencies: dependencies.map((d) => snapshot(d)) }),
    },
    signal,
  )
  signal.throwIfAborted()
  if (!skin) throw new Error('Missing Maker body skin')
  return { tongue, skin }
}

export async function loadMakerBodyTongue(
  base: File,
  sex: 0 | 1,
  compressed: boolean,
  signal: AbortSignal,
) {
  if (base.name !== 'oo_base.unity3d') throw new Error('Select the Maker base archive')
  const { tongue } = await run(
    { kind: 'makerBodyTongue', source: snapshot(base), sex, compressed },
    signal,
  )
  signal.throwIfAborted()
  return tongue
}

export async function loadMakerHeadRig(
  masks: File,
  head: File,
  selection: MakerHeadSelection,
  signal: AbortSignal,
  materials?: MakerHeadMaterials,
) {
  signal.throwIfAborted()
  if (masks.name !== 'customshape.unity3d' || 'chara/' + head.name !== selection.prefab.archive)
    throw new Error('Select the Maker shape masks and the matching head archive')
  const result = await run(
    {
      kind: 'makerHeadRig',
      source: snapshot(head),
      masks: snapshot(masks),
      selection,
      ...(materials && {
        materials: {
          dependencies: materials.dependencies.map((d) => snapshot(d)),
          compressed: materials.compressed,
        },
      }),
    },
    signal,
  )
  signal.throwIfAborted()
  return result.head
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
