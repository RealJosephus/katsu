import { baseFaceLayers, extraFaceLayers, readFaceLayerLists } from '../formats/kk/faceLayers'
import { baseBodyLayers, extraBodyLayers, readBodyLayerLists } from '../formats/kk/bodyLayers'
import { matchesMakerAssembly, type MakerLiveBindings } from '../document/makerAssembly'
import { readMakerPreset } from '../document/makerPreset'
import { baseAppearance, extraAppearance, readAppearanceLists } from '../formats/kk/appearance'
import { readMakerScripts } from '../assets/makerScripts'
import {
  changeMakerHead,
  readMakerFaceFeatures,
  readMakerFaceMakeup,
  resetMakerFace,
} from '../document/makerFacePreset'
import { readForegroundSettings } from '../formats/kk/foreground'
import { readMakerHeadState } from '../formats/kk/headState'
import { readMakerBodyAppearance } from '../formats/kk/bodyAppearance'
import { readAccessorySettings } from '../formats/kk/wardrobeDetail'
import { readMakerReferences, readWardrobe } from '../formats/kk/wardrobe'
import { readWardrobePackage, type WardrobeMember } from '../assets/wardrobePackage'
import { readWardrobeImage } from '../assets/wardrobeImage'
import { readBundleExports, type BundleObjectRef } from '../assets/bundleObject'
import { readWardrobePrefab } from '../scene/wardrobePrefab'
import { readMaterialTexture, type MaterialTextureRef } from '../assets/materialTexture'
import { readMakerCurves } from '../assets/makerCurves'
import type { EyePattern } from '../formats/kk/eyePatterns'
import { readMakerEyes } from '../assets/makerEyes'
import { readMakerGarmentPatterns } from '../assets/makerGarmentPatterns'
import { readMakerTextures, readWardrobeTexture } from '../assets/makerTextures'
import { readMakerPatterns } from '../assets/makerPatterns'
import { readMakerTracking } from '../assets/makerTracking'
import { readMakerDetailTitles } from '../assets/makerMenus'
import { readMakerNeck } from '../assets/makerNeck'
import { readMakerGaze } from '../assets/makerGaze'
import { readMakerFace } from '../assets/makerFace'
import { readMakerHeadRig, type MakerHeadSelection } from '../scene/makerHead'
import { readMakerSkeleton } from '../scene/makerSkeleton'
import { readMakerIdle } from '../assets/makerIdle'
import { readMakerBody } from '../scene/makerBodyTongue'
import { bodyTemplate, faceTemplate, readMakerSkinTemplate } from '../scene/makerSkinTemplate'
import { readKKProfile, type PluginHost } from '../assets/kkProfile'
import type { PackageInput } from '../assets/catalog'
import { inspectFile, inspectMember, prepareCopy } from '../document/files'
import { readSceneAnimation } from '../document/scene'
import {
  readActorControls,
  readActorRigControls,
  readItemControls,
  type ItemControlIndex,
  type ControlIndex,
} from '../formats/studio/controls'
import { readStudioSkeleton } from '../formats/studio/skeleton'
import { readStudioTable } from '../formats/studio/table'
import { readStudioItemLists } from '../formats/studio/items'
import { readStudioItemPackage } from '../formats/studio/itemPackages'
import { readStudioItemBones } from '../formats/studio/itemBones'
import { readRouteControls, type StudioRouteIndex } from '../formats/studio/routes'
import {
  stageStudio,
  type StudioRouteEdit,
  type StudioRouteSession,
} from '../formats/studio/extension'
import type { Asset, Edit } from '../document/workspace'
import { inspectionReader } from '../document/inspection'
import { sha256 } from '../io/digest'
import { assertOrigin, blobSource, readSpans, span, smallFileLimit, type Span } from '../io/source'
import { snapshot, type Snapshot } from '../io/patch'
import { readZipDirectory } from '../assets/zip'
import { copyZipEntry, readZipEntry, storedZipRange } from '../assets/zipContent'
import { cachedUnityFile, unityFile, type UnityDirectory } from '../assets/unity'
import { readMakerSkin } from '../assets/makerSkin'
import { readMakerCaptions } from '../assets/makerCaptions'
import { readMakerAmbient } from '../assets/makerScene'
import { readSerializedFile } from '../assets/serialized'
import { createRigReader } from '../assets/rig'
import { readObjectLinks } from '../assets/objectLinks'
import { readAnimatorState } from '../assets/animator'
import { readTransformClip } from '../assets/animationClip'
import { decodeTexture, decodeUnityBlock } from '../assets/decoder'
import { readRiggedScene } from '../scene/unity'
import { readVrmScene } from '../scene/vrm'
import { readPmxScene } from '../scene/pmx'

export type FileInput = { source: Snapshot; inspection: Asset['inspection'] }

export interface BundleInput {
  source: Snapshot
  inspection: Asset['inspection']
  directory: UnityDirectory
  ordinal: number
}

export type Request =
  | { kind: 'kkProfile'; host: PluginHost; files: readonly PackageInput[] }
  | { kind: 'digest'; file: Blob }
  | {
      kind: 'makerAssembly'
      source: Snapshot
      candidate: Snapshot
      live?: MakerLiveBindings
    }
  | { kind: 'makerCurves'; source: Snapshot; base: Snapshot; head: Snapshot }
  | { kind: 'makerSkeleton'; source: Snapshot }
  | { kind: 'makerIdle'; source: Snapshot; poses: Snapshot }
  | {
      kind: 'makerBodyTongue'
      source: Snapshot
      sex: 0 | 1
      compressed: boolean
      includeSkin?: boolean
      dependencies?: readonly Snapshot[]
    }
  | { kind: 'makerPreset'; source: Snapshot; sex: 0 | 1 }
  | { kind: 'makerFaceFeatures'; source: Snapshot }
  | { kind: 'makerFaceMakeup'; source: Snapshot }
  | { kind: 'makerBodyAppearance'; source: Snapshot }
  | { kind: 'makerHeadState'; source: Snapshot; config: Snapshot }
  | { kind: 'makerFaceTemplate'; source: Snapshot; compressed: boolean }
  | { kind: 'makerBodyTemplate'; source: Snapshot; compressed: boolean }
  | { kind: 'makerFaceLayers'; source: Snapshot; additional: Snapshot }
  | { kind: 'makerBodyLayers'; source: Snapshot; additional: Snapshot }
  | { kind: 'makerAppearance'; source: Snapshot; additional: Snapshot }
  | { kind: 'makerFaceReset'; source: Snapshot; name: string; list: Snapshot; archive: Snapshot }
  | { kind: 'makerHeadChange'; source: Snapshot; name: string; head: number }
  | { kind: 'makerEyes'; source: Snapshot; eyes: readonly EyePattern[]; compressed: boolean }
  | {
      kind: 'makerTextures'
      source: Snapshot
      names: readonly string[]
      compressed: boolean
      sampling?: 'kkMask'
    }
  | { kind: 'makerFace'; source: Snapshot }
  | {
      kind: 'makerHeadRig'
      source: Snapshot
      masks: Snapshot
      selection: MakerHeadSelection
      materials?: { dependencies: readonly Snapshot[]; compressed: boolean }
    }
  | { kind: 'makerPatterns'; source: Snapshot; characters: Snapshot }
  | { kind: 'makerGarmentPatterns'; source: Snapshot; distribution: number }
  | { kind: 'makerWardrobe'; source: Snapshot; format: 'card' | 'outfit' }
  | { kind: 'makerReferences'; source: Snapshot; format: 'card' | 'outfit' }
  | { kind: 'makerWardrobePackage'; source: Snapshot }
  | { kind: 'bundleExports'; source: Snapshot }
  | { kind: 'makerWardrobePrefab'; source: Snapshot; name: string; selection: BundleObjectRef }
  | {
      kind: 'makerMaterialTexture'
      source: Snapshot
      selection: MaterialTextureRef
      firstLevel: number
      compressed: boolean
    }
  | { kind: 'makerWardrobeImage'; source: Snapshot; member: WardrobeMember }
  | {
      kind: 'makerWardrobeTexture'
      source: Snapshot
      name: string
      compressed: boolean
      sampling?: 'kkMask'
      selection?: BundleObjectRef
    }
  | { kind: 'makerTracking'; source: Snapshot }
  | { kind: 'makerDetailTitles'; source: Snapshot }
  | { kind: 'makerNeck'; source: Snapshot }
  | { kind: 'makerGaze'; source: Snapshot }
  | { kind: 'makerSkin'; source: Snapshot; resource: Snapshot }
  | { kind: 'makerCaptions'; source: Snapshot }
  | { kind: 'makerAmbient'; source: Snapshot }
  | { kind: 'makerForeground'; source: Snapshot }
  | { kind: 'makerAccessorySettings'; source: Snapshot }
  | { kind: 'open'; source: Snapshot; name: string }
  | ({ kind: 'objects' } & BundleInput)
  | ({ kind: 'hierarchy' } & BundleInput)
  | ({ kind: 'transformAnimation'; gameObjectId: bigint } & BundleInput)
  | ({ kind: 'studioSkeleton' } & BundleInput)
  | ({ kind: 'studioTable'; name: string } & BundleInput)
  | ({ kind: 'studioItemLists' } & BundleInput)
  | ({ kind: 'studioItemBones' } & BundleInput)
  | ({ kind: 'geometry' } & BundleInput)
  | ({ kind: 'avatarGeometry' } & FileInput)
  | ({ kind: 'modelGeometry' } & FileInput)
  | ({ kind: 'sceneAnimation' } & FileInput)
  | ({ kind: 'studioItemPackage'; includeBones?: boolean } & FileInput)
  | ({ kind: 'actorControls'; index: ControlIndex } & FileInput)
  | ({ kind: 'itemControls'; index: ItemControlIndex } & FileInput)
  | ({ kind: 'routeControls'; index: StudioRouteIndex } & FileInput)
  | {
      kind: 'editRoutes'
      source: Snapshot
      name: string
      routes: readonly StudioRouteEdit[]
      routeSession?: StudioRouteSession
    }
  | ({ kind: 'actorRigControls'; index: ControlIndex } & FileInput)
  | ({ kind: 'links'; pathId: bigint; offset: number; length: number } & BundleInput)
  | ({ kind: 'logical'; range: Span } & BundleInput)
  | {
      kind: 'member'
      record?: Span
      path?: string
      source: Snapshot
      ordinal: number
      offset: number
      inspection: Asset['inspection']
    }
  | { kind: 'checkMember'; source: Snapshot; ordinal: number; offset: number }
  | { kind: 'copy'; source: Snapshot; edits: readonly Edit[] }
  | { kind: 'read'; source: Snapshot; range: Span }

export async function execute(request: Request) {
  if (request.kind === 'kkProfile') {
    return { kind: request.kind, profile: await readKKProfile(request.host, request.files) }
  }
  if (request.kind === 'digest') {
    if (request.file.size > 64 * 1024 * 1024) throw new RangeError('Link files up to 64 MiB.')
    const bytes = await request.file.arrayBuffer()
    return { kind: request.kind, digest: await sha256(bytes) }
  }
  const { source } = request
  switch (request.kind) {
    case 'makerFaceFeatures':
      return { kind: request.kind, features: await readMakerFaceFeatures(source) }
    case 'makerFaceMakeup':
      return { kind: request.kind, makeup: await readMakerFaceMakeup(source) }
    case 'makerBodyAppearance': {
      const body = await readMakerBodyAppearance(
        blobSource(source.blob, source.token, source.version),
      )
      return { kind: request.kind, body }
    }
    case 'makerHeadState': {
      const { config } = request
      const state = await readMakerHeadState(
        blobSource(source.blob, source.token, source.version),
        blobSource(config.blob, config.token, config.version),
      )
      return { kind: request.kind, state }
    }
    case 'makerBodyTemplate':
    case 'makerFaceTemplate': {
      const entry = await readMakerSkinTemplate(
        request.kind === 'makerFaceTemplate' ? 'face' : 'body',
        blobSource(source.blob, source.token, source.version),
        decodeUnityBlock,
        request.compressed,
        (format, bytes, width, height) => decodeTexture(format, bytes, width, height, 'kkMask'),
      )
      if (request.kind === 'makerFaceTemplate')
        return { kind: request.kind, template: faceTemplate(entry) }
      return { kind: request.kind, template: bodyTemplate(entry) }
    }
    case 'makerBodyLayers':
    case 'makerFaceLayers':
    case 'makerAppearance': {
      const scripts = (file: Snapshot, names: readonly string[]) =>
        readMakerScripts(blobSource(file.blob, file.token, file.version), names, decodeUnityBlock)
      if (request.kind === 'makerBodyLayers') {
        const base = await scripts(source, baseBodyLayers)
        const extra = await scripts(request.additional, extraBodyLayers)
        return { kind: request.kind, catalog: readBodyLayerLists(base, extra) }
      }
      if (request.kind === 'makerFaceLayers') {
        const base = await scripts(source, baseFaceLayers)
        const extra = await scripts(request.additional, extraFaceLayers)
        return { kind: request.kind, catalog: readFaceLayerLists(base, extra) }
      }
      const base = await scripts(source, baseAppearance)
      const extra = await scripts(request.additional, extraAppearance)
      return { kind: request.kind, catalog: readAppearanceLists(base, extra) }
    }
    case 'makerHeadChange': {
      const result = await changeMakerHead(source, request.name, request.head)
      return { kind: request.kind, ...result }
    }
    case 'makerFaceReset': {
      const { list, archive, name } = request
      const result = await resetMakerFace(
        source,
        name,
        blobSource(list.blob, list.token, list.version),
        blobSource(archive.blob, archive.token, archive.version),
        decodeUnityBlock,
      )
      return { kind: request.kind, ...result }
    }
    case 'makerPreset': {
      const preset = await readMakerPreset(
        blobSource(source.blob, source.token, source.version),
        request.sex,
        decodeUnityBlock,
      )
      return { kind: request.kind, preset }
    }
    case 'makerAccessorySettings': {
      const settings = await readAccessorySettings(
        blobSource(source.blob, source.token, source.version),
      )
      return { kind: request.kind, settings }
    }
    case 'makerForeground': {
      const settings = await readForegroundSettings(
        blobSource(source.blob, source.token, source.version),
      )
      return { kind: request.kind, settings }
    }
    case 'makerAssembly':
      return {
        kind: request.kind,
        matches: await matchesMakerAssembly(source, request.candidate, undefined, request.live),
      }
    case 'makerNeck': {
      const neck = await readMakerNeck(
        blobSource(source.blob, source.token, source.version),
        decodeUnityBlock,
      )
      return { kind: request.kind, neck }
    }
    case 'makerGaze': {
      const gaze = await readMakerGaze(
        blobSource(source.blob, source.token, source.version),
        decodeUnityBlock,
      )
      return { kind: request.kind, gaze }
    }
    case 'makerDetailTitles': {
      const titles = await readMakerDetailTitles(
        blobSource(source.blob, source.token, source.version),
        decodeUnityBlock,
      )
      return { kind: request.kind, titles }
    }
    case 'makerTracking': {
      const menus = await readMakerTracking(
        blobSource(source.blob, source.token, source.version),
        decodeUnityBlock,
      )
      return { kind: request.kind, menus }
    }
    case 'makerPatterns': {
      const data = (input: Snapshot) => blobSource(input.blob, input.token, input.version)
      const catalog = await readMakerPatterns(
        data(source),
        data(request.characters),
        decodeUnityBlock,
      )
      return { kind: request.kind, catalog }
    }
    case 'bundleExports': {
      const directory = await readBundleExports(
        blobSource(source.blob, source.token, source.version),
        decodeUnityBlock,
      )
      return { kind: request.kind, directory }
    }
    case 'makerWardrobePrefab': {
      const scene = await readWardrobePrefab(
        blobSource(source.blob, source.token, source.version),
        request.name,
        request.selection,
        decodeUnityBlock,
      )
      return { kind: request.kind, scene }
    }
    case 'makerMaterialTexture': {
      const object = await readMaterialTexture(
        blobSource(source.blob, source.token, source.version),
        request.selection,
        request.firstLevel,
        request.compressed,
        decodeUnityBlock,
        decodeTexture,
      )
      return { kind: request.kind, object }
    }
    case 'makerWardrobeTexture': {
      const object = await readWardrobeTexture(
        blobSource(source.blob, source.token, source.version),
        request.name,
        decodeUnityBlock,
        decodeTexture,
        request.compressed,
        undefined,
        request.selection,
        request.sampling,
      )
      return { kind: request.kind, object }
    }
    case 'makerWardrobeImage': {
      const image = await readWardrobeImage(
        blobSource(source.blob, source.token, source.version),
        request.member,
      )
      const decoded = await createImageBitmap(image.blob, {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
      })
      try {
        if (decoded.width !== image.width || decoded.height !== image.height)
          throw new Error('Inconsistent wardrobe image size')
        return { kind: request.kind, image }
      } finally {
        decoded.close()
      }
    }
    case 'makerWardrobePackage': {
      const pack = await readWardrobePackage(blobSource(source.blob, source.token, source.version))
      return { kind: request.kind, pack }
    }
    case 'makerReferences': {
      const resolvers = await readMakerReferences(
        blobSource(source.blob, source.token, source.version),
        request.format,
      )
      return { kind: request.kind, resolvers }
    }
    case 'makerWardrobe': {
      const wardrobe = await readWardrobe(
        blobSource(source.blob, source.token, source.version),
        request.format,
      )
      return { kind: request.kind, wardrobe }
    }
    case 'makerGarmentPatterns': {
      const patterns = await readMakerGarmentPatterns(
        blobSource(source.blob, source.token, source.version),
        request.distribution,
        decodeUnityBlock,
      )
      return { kind: request.kind, patterns }
    }
    case 'makerTextures': {
      const { sampling } = request
      const textures = await readMakerTextures(
        blobSource(source.blob, source.token, source.version),
        new Set(request.names),
        decodeUnityBlock,
        request.compressed
          ? undefined
          : (format, bytes, width, height) => decodeTexture(format, bytes, width, height, sampling),
      )
      return { kind: request.kind, textures }
    }
    case 'makerEyes': {
      const textures = await readMakerEyes(
        blobSource(source.blob, source.token, source.version),
        request.eyes,
        decodeUnityBlock,
        request.compressed ? undefined : decodeTexture,
      )
      return { kind: request.kind, textures }
    }
    case 'makerHeadRig': {
      const { masks, selection, materials } = request
      const head = await readMakerHeadRig(
        blobSource(source.blob, source.token, source.version),
        blobSource(masks.blob, masks.token, masks.version),
        selection,
        decodeUnityBlock,
        undefined,
        materials && {
          dependencies: materials.dependencies.map((d) => blobSource(d.blob, d.token, d.version)),
          compressed: materials.compressed,
          expand: decodeTexture,
        },
      )
      return { kind: request.kind, head }
    }
    case 'makerFace': {
      const face = await readMakerFace(
        blobSource(source.blob, source.token, source.version),
        decodeUnityBlock,
      )
      return { kind: request.kind, face }
    }
    case 'makerBodyTongue': {
      const { dependencies } = request
      const body = await readMakerBody(
        blobSource(source.blob, source.token, source.version),
        request.sex,
        decodeUnityBlock,
        {
          compressed: request.compressed,
          expand: decodeTexture,
          ...(dependencies && {
            dependencies: dependencies.map((d) => blobSource(d.blob, d.token, d.version)),
          }),
        },
        !!request.includeSkin,
      )
      return { kind: request.kind, ...body }
    }
    case 'makerIdle': {
      const { poses } = request
      const idle = await readMakerIdle(
        blobSource(source.blob, source.token, source.version),
        blobSource(poses.blob, poses.token, poses.version),
        decodeUnityBlock,
      )
      return { kind: request.kind, idle }
    }
    case 'makerSkeleton': {
      const skeleton = await readMakerSkeleton(
        blobSource(source.blob, source.token, source.version),
        decodeUnityBlock,
      )
      return { kind: request.kind, skeleton }
    }
    case 'makerCurves': {
      const data = (input: Snapshot) => blobSource(input.blob, input.token, input.version)
      const curves = await readMakerCurves(
        data(source),
        data(request.base),
        data(request.head),
        decodeUnityBlock,
      )
      return { kind: request.kind, curves }
    }
    case 'makerAmbient': {
      const sky = await readMakerAmbient(blobSource(source.blob, source.token, source.version))
      return { kind: request.kind, sky }
    }
    case 'makerCaptions': {
      const captions = await readMakerCaptions(
        blobSource(source.blob, source.token, source.version),
      )
      return { kind: request.kind, captions }
    }
    case 'makerSkin': {
      const { resource } = request
      const skin = await readMakerSkin(
        blobSource(source.blob, source.token, source.version),
        blobSource(resource.blob, resource.token, resource.version),
      )
      return { kind: request.kind, skin }
    }
    case 'editRoutes': {
      const { routes, routeSession } = request
      const { copy, session } = await stageStudio(source, {
        routes,
        ...(routeSession && { routeSession }),
      })
      if (copy === source.blob) return { kind: request.kind, changed: false as const }
      const next = { ...snapshot(copy), token: source.token }
      const asset = await inspectFile(next, request.name, undefined, true)
      return {
        kind: request.kind,
        changed: true as const,
        session,
        asset: session?.unverifiedPlugins.length
          ? {
              ...asset,
              sections: [
                ...asset.sections,
                ...session.unverifiedPlugins.map((id) => 'Route references unverified · ' + id),
              ],
            }
          : asset,
      }
    }
    case 'routeControls': {
      const input = await inspectionReader(source, request.inspection)
      return { kind: request.kind, controls: await readRouteControls(input, request.index) }
    }
    case 'itemControls': {
      const input = await inspectionReader(source, request.inspection)
      return { kind: request.kind, controls: await readItemControls(input, request.index) }
    }
    case 'actorRigControls':
    case 'actorControls': {
      const input = await inspectionReader(source, request.inspection)
      if (request.kind === 'actorRigControls')
        return { kind: request.kind, controls: await readActorRigControls(input, request.index) }
      return { kind: request.kind, controls: await readActorControls(input, request.index) }
    }
    case 'studioItemPackage': {
      const input = await inspectionReader(source, request.inspection)
      return {
        kind: request.kind,
        items: await readStudioItemPackage(input, undefined, request.includeBones),
      }
    }
    case 'sceneAnimation': {
      const input = await inspectionReader(source, request.inspection)
      return { kind: request.kind, animation: await readSceneAnimation(input) }
    }
    case 'modelGeometry': {
      const input = await inspectionReader(source, request.inspection)
      const scene = readPmxScene(await input.read(0, input.size))
      return { kind: request.kind, scene }
    }
    case 'avatarGeometry': {
      const input = await inspectionReader(source, request.inspection)
      const scene = readVrmScene(await input.read(0, input.size))
      return { kind: request.kind, scene }
    }
    case 'links':
    case 'objects':
    case 'hierarchy':
    case 'transformAnimation':
    case 'studioSkeleton':
    case 'studioTable':
    case 'studioItemLists':
    case 'studioItemBones':
    case 'geometry':
    case 'logical': {
      const input = await inspectionReader(source, request.inspection)
      if (request.kind !== 'objects' && request.kind !== 'links' && request.kind !== 'logical') {
        const file = cachedUnityFile(input, request.directory, request.ordinal, decodeUnityBlock)
        try {
          const data = await readSerializedFile(file)
          if (request.kind === 'transformAnimation') {
            const state = await readAnimatorState(file, data, request.gameObjectId)
            const clip = await readTransformClip(file, data, state)
            return { kind: request.kind, state, clip }
          }
          if (request.kind === 'studioItemBones') {
            return { kind: request.kind, bones: await readStudioItemBones(file, data) }
          }
          if (request.kind === 'studioItemLists') {
            const lists = await readStudioItemLists(file, data)
            return { kind: request.kind, lists }
          }
          if (request.kind === 'studioTable') {
            const table = await readStudioTable(file, data, request.name)
            return { kind: request.kind, table }
          }
          if (request.kind === 'studioSkeleton') {
            const skeleton = await readStudioSkeleton(file, data)
            return { kind: request.kind, skeleton }
          }
          if (request.kind === 'hierarchy') {
            const hierarchy = await createRigReader(file, data).hierarchy()
            return { kind: request.kind, hierarchy }
          }
          const scene = await readRiggedScene(file, data)
          return { kind: request.kind, scene }
        } finally {
          file.clearCache()
        }
      }
      const file = unityFile(input, request.directory, request.ordinal, decodeUnityBlock)
      if (request.kind === 'logical') {
        if (request.range.length > 4096) throw new RangeError('Select at most 4096 bytes.')
        const bytes = await readSpans(file, [request.range])
        return { kind: request.kind, bytes }
      }
      const data = await readSerializedFile(file)
      if (request.kind === 'links') {
        const record = data.objects.get(request.pathId)
        if (
          !record ||
          record.range.offset !== request.offset ||
          record.range.length !== request.length
        )
          throw new Error('The object directory changed. Reopen this bundle.')
        const tree = data.types[record.typeIndex]!.nodes
        if (!tree) throw new Error('This type has no embedded layout.')
        const links = await readObjectLinks(file, data, request.pathId)
        return { kind: request.kind, links, tree }
      }
      const objects = Array.from(
        data.objects.values(),
        ({ pathId, classId, typeIndex, range }) => ({
          pathId: pathId.toString(),
          classId,
          typeIndex,
          offset: range.offset,
          length: range.length,
        }),
      )
      return {
        kind: request.kind,
        objects,
        format: data.formatVersion,
        engine: data.unityVersion,
        trees: data.hasTypeTree,
        types: data.types.length,
        externalCount: data.externals.length,
      }
    }
    case 'member':
    case 'checkMember': {
      const archive = await inspectionReader(
        source,
        request.kind === 'member' ? request.inspection : undefined,
      )
      const entry = (await readZipDirectory(archive)).entries[request.ordinal]
      if (!entry || entry.localOffset !== request.offset)
        throw new Error('ZIP member changed. Reopen this archive.')
      if (
        request.kind === 'member' &&
        request.path !== undefined &&
        entry.name.replaceAll('\\', '/') !== request.path
      )
        throw new Error('Mismatched ZIP member path')
      if (request.kind === 'member' && request.record) {
        assertOrigin(archive, request.record)
        if (
          request.record.offset !== entry.record.offset ||
          request.record.length !== entry.record.length
        )
          throw new Error('Mismatched ZIP member record')
      }
      if (request.kind === 'checkMember') {
        const checked = await copyZipEntry(archive, entry, new WritableStream(), {
          maxBytes: entry.size,
        })
        return { kind: request.kind, ...checked }
      }
      const name = entry.name.split(/[\\/]/).at(-1)!
      const storedBundle = entry.method === 0 && /\.(unity3d|bundle|assetbundle)$/i.test(name)
      let asset
      if (storedBundle) {
        const at = await storedZipRange(archive, entry, 0, entry.size)
        asset =
          at.length <= smallFileLimit
            ? await inspectMember(await archive.read(at.offset, at.length), name)
            : await inspectFile(snapshot(source.blob.slice(at.offset, at.offset + at.length)), name)
      } else {
        asset = await inspectMember(await readZipEntry(archive, entry), name)
      }
      if (storedBundle && asset.format !== 'unity')
        throw new Error('Expected a stored UnityFS bundle.')
      return {
        kind: request.kind,
        asset: {
          ...asset,
          sections: [
            ...asset.sections,
            'ZIP entry ' +
              (request.ordinal + 1) +
              ' · ' +
              entry.name +
              (storedBundle ? ' · Range access, CRC-32 unchecked' : ' · CRC-32 verified'),
          ],
        },
      }
    }
    case 'open':
      return { kind: request.kind, asset: await inspectFile(source, request.name, undefined, true) }
    case 'copy':
      return { kind: request.kind, ...(await prepareCopy(source, request.edits)) }
    case 'read': {
      if (request.range.length > 4096) throw new RangeError('Select at most 4096 bytes.')
      const reader = blobSource(source.blob, source.token, source.version)
      const bytes = await readSpans(reader, [request.range])
      return { kind: request.kind, range: span(source, request.range.offset, bytes.length), bytes }
    }
  }
}

export type Response = Awaited<ReturnType<typeof execute>> | { kind: 'error'; message: string }
