import type { MakerIdle } from '../../../assets/makerIdle'
import type { Asset, Workspace } from '../../../document/workspace'
import {
  makerBustStatus,
  makerDynamicState,
  makerExpressionState,
  makerShapeState,
  type MakerSelection,
} from '../../../document/maker'
import { bindForegroundControls } from '../../../document/makerForeground'
import { bindPupilControls } from '../../../document/makerPupils'
import { bindSkinColors } from '../../../document/makerSkinColors'
import { bindSkinLighting } from '../../../document/makerSkinLighting'
import { bindMakerBodyTongue } from '../../../scene/makerBodyTongue'
import { bindMakerBodySkin } from '../../../scene/makerBodySkin'
import { makerLoadedBustMask } from '../../../scene/makerBustShape'
import type { MakerLineSettings } from '../../../scene/makerEyeLight'
import type { EyeRates } from '../../../scene/makerGaze'
import { bindMakerEyes } from '../../../scene/makerEyes'
import { bindMakerFace, bindMakerPatterns } from '../../../scene/makerFace'
import { makerHeadSlots } from '../../../scene/makerHeadSlots'
import { createMakerPlayback, type MakerPlaybackStep } from '../../../scene/makerPlayback'
import { createMakerPose } from '../../../scene/makerPose'
import { bindDetailOptions } from './skinDetails'
import {
  bindMakerFaceLines,
  bindMakerHeadMouth,
  bindMakerHeadSkin,
  bindMakerIrises,
  bindMakerSclera,
  bindMakerSpecialEyes,
  bindMakerTears,
  loadMakerAppearanceLists,
  loadMakerBodyRig,
  loadMakerCurves,
  loadMakerEyes,
  loadMakerFaceLayerLists,
  loadMakerFaceLayers,
  loadMakerFaceMakeup,
  loadMakerFaceTemplate,
  loadMakerForeground,
  loadMakerHeadBase,
  loadMakerHeadRig,
  loadMakerHeadState,
  loadMakerPatterns,
  loadMakerSkeleton,
  loadMakerSkinDetails,
  mountMakerHead,
  prepareMakerFaceReset,
  prepareMakerHeadChange,
  prepareMakerHeadView,
} from '../maker'

export type MakerHeadAction =
  | { readonly kind: 'current' }
  | { readonly kind: 'change'; readonly head: number }
  | { readonly kind: 'reset' }

interface LibraryOptions {
  readonly archives: ReadonlyMap<string, File>
  readonly config: File
  readonly compressed: boolean
  readonly quality: MakerLineSettings['quality']
  readonly idle?: MakerIdle
}

// The original head references materials in other CABs. Both additional
// prefabs are self-contained. Object resolution still checks every PPtr.
const external = [
  'mt_eye_hi_down_00',
  'mt_eye_hi_up_00',
  'mt_eye_00',
  'mt_eyeline_down_00',
  'mt_eyeline_up_00',
  'mt_nose_00',
  'mt_eyebrow_00',
  'mm_base',
]

/** Own one file selection, independent of any particular character.
 * Aborting its lifetime also invalidates candidates awaiting GPU upload. */
export async function loadMakerHeadLibrary(
  { archives: files, config, compressed, quality, idle }: LibraryOptions,
  lifetime: AbortSignal,
) {
  lifetime.throwIfAborted()
  const archives = new Map(files)
  function file(path: string) {
    const source = archives.get(path)
    if (!source || source.name !== path.split('/').at(-1))
      throw new Error('Missing Maker head archive: ' + path)
    return source
  }
  const main = file('list/characustom/00.unity3d')
  const additional = file('list/characustom/50.unity3d')
  const masks = file('list/customshape.unity3d')
  const base = file('chara/oo_base.unity3d')
  const settings = await loadMakerForeground(config, lifetime)
  const catalog = await loadMakerAppearanceLists(main, additional, lifetime)
  const layers = await loadMakerFaceLayerLists(main, additional, lifetime)
  const skeleton = await loadMakerSkeleton(base, lifetime)
  const { body } = await loadMakerCurves(masks, base, file('chara/bo_head_00.unity3d'), lifetime)
  const patterns = await loadMakerPatterns(file('custom/customscenelist.unity3d'), main, lifetime)
  const textures = await loadMakerEyes(
    file('chara/mt_eye_00.unity3d'),
    patterns,
    compressed,
    lifetime,
  )
  const materialsBase = file('chara/mm_base.unity3d')
  const template = await loadMakerFaceTemplate(materialsBase, compressed, lifetime)
  const details = await loadMakerSkinDetails(catalog, archives, compressed, lifetime)
  const pending = new WeakMap<Workspace, AbortController>()
  type Actor = ReturnType<typeof createMakerPlayback>
  const active = new WeakMap<Workspace, { id: string; asset: Asset; actor: Actor }>()
  const bodies = new Map<
    0 | 1,
    {
      tongue: ReturnType<typeof bindMakerBodyTongue>
      skin: ReturnType<typeof bindMakerBodySkin>
    }
  >()

  async function bodyRig(sex: 0 | 1, signal: AbortSignal) {
    const known = bodies.get(sex)
    if (known) return known
    const source = await loadMakerBodyRig(base, sex, compressed, signal, [materialsBase])
    const rig = {
      tongue: bindMakerBodyTongue(source.tongue, skeleton),
      skin: bindMakerBodySkin(source.skin, skeleton),
    }
    bodies.set(sex, rig)
    return rig
  }

  function choice(id: number) {
    const row = catalog.heads.get(id)
    if (!row) throw new RangeError('Missing Maker head choice: ' + id)
    return row
  }
  function materials(id: number) {
    const dependencies = id === 0 ? external.map((key) => file('chara/' + key + '.unity3d')) : []
    return { dependencies, compressed }
  }
  function stage(workspace: Workspace, action: MakerHeadAction, signal: AbortSignal) {
    switch (action.kind) {
      case 'current':
        return prepareMakerHeadView(workspace, signal)
      case 'reset':
        return prepareMakerFaceReset(
          workspace,
          additional,
          file('chara/face_preset_50.unity3d'),
          signal,
        )
      case 'change': {
        const row = choice(action.head)
        return prepareMakerHeadChange(
          workspace,
          masks,
          file(row.prefab.archive),
          row,
          signal,
          materials(row.id),
        )
      }
    }
  }

  /** Prepare the face in character space. The caller supplies the last
   * completed look rates and finishes body animation and device resources
   * before publishing the replacement. */
  async function prepare(
    workspace: Workspace,
    action: MakerHeadAction,
    rates: EyeRates,
    request: AbortSignal,
  ) {
    lifetime.throwIfAborted()
    request.throwIfAborted()
    // Two requests can share a revision until either one commits. Retire
    // even a fully prepared candidate when a newer selection starts.
    const owner = new AbortController()
    pending.get(workspace)?.abort()
    pending.set(workspace, owner)
    const signal = AbortSignal.any([lifetime, request, owner.signal])
    const gaze = { ...rates }
    const candidate = await stage(workspace, action, signal)
    const { asset, selection, check } = candidate
    check()
    const shape = makerShapeState(selection)
    const bustStatus = makerBustStatus(selection)
    const expression = makerExpressionState(selection)
    const colors = bindSkinColors(asset).select(selection)
    const lighting = bindSkinLighting(asset).select(selection).face
    const detail = bindDetailOptions(asset, selection, details).select().face
    const state = await loadMakerHeadState(asset, config, signal)
    check()
    const lines = await loadMakerFaceLayers(asset, layers, archives, compressed, signal)
    check()
    const row = choice(lines.features.headId)
    if ('head' in candidate && row.id !== candidate.head)
      throw new Error('Mismatched Maker face reset')
    const rig =
      'rig' in candidate
        ? candidate.rig
        : await loadMakerHeadRig(masks, file(row.prefab.archive), row, signal, materials(row.id))
    check()
    const head = mountMakerHead(rig, skeleton.nodes, skeleton.anchor, skeleton.rootBone)
    const slots = makerHeadSlots(head.renderers, lines.features.doubleTooth, state.tears)
    const eyes = bindMakerEyes(slots.entries, patterns.eyes)
    const { eyePattern, browPattern, mouthPattern } = expression
    if (eyePattern === undefined || browPattern === undefined || mouthPattern === undefined)
      throw new Error('Missing Maker face pattern controls')
    const eye = eyes.select(eyePattern)
    const foreground = bindForegroundControls(asset, settings).select(selection, eye.pattern)
    const pupils = bindPupilControls(asset, eyes.iris, true).select(selection, gaze, 0)
    const makeup = await loadMakerFaceMakeup(asset, layers, archives, compressed, signal)
    check()
    const base = await loadMakerHeadBase(row, archives, compressed, signal)
    check()
    const meshes = slots.bind(
      bindMakerHeadSkin(head, {
        template,
        base,
        selection: makeup,
        colors,
        state,
        lighting,
        detail,
      }),
      bindMakerFaceLines(head, lines, colors.skinMainColor, quality),
      bindMakerSclera(head, lines, quality),
      bindMakerIrises(
        head,
        lines,
        shape.values[44 + 33]!,
        [pupils.get(eyes.iris[0]!)!, pupils.get(eyes.iris[1]!)!],
        quality,
      ),
      bindMakerHeadMouth(head, lines.features),
      bindMakerSpecialEyes(head),
      bindMakerTears(head, state.tears, quality),
    )
    if (asset.makerSex === undefined) throw new Error('Missing Maker body selection')
    const tongue = { head: slots.tongue, body: meshes.length }
    const rigBody = await bodyRig(asset.makerSex, signal)
    meshes.push(rigBody.tongue)
    check()
    const face = {
      data: rig.face,
      tongue,
      renderers: slots.expressions,
      patterns: { eyes: eye.pattern.morph, brows: browPattern, mouth: mouthPattern },
      gaze: { horizontal: gaze.left, vertical: gaze.vertical },
    }
    const morph = bindMakerFace(face, meshes)
    const controls = bindMakerPatterns(face, meshes.length, expression, eyes)
    const curves = { body, head: rig.curves }
    const proportions = {
      body: skeleton.body,
      sex: asset.makerSex,
      ...(bustStatus && { bustMask: makerLoadedBustMask(bustStatus) }),
    }
    const actor = idle && createMakerPlayback(head.nodes, curves, { ...proportions, idle })
    const headPose = actor?.pose ?? createMakerPose(head.nodes, curves, [], proportions)
    const id = selection.selected.id
    const previous = active.get(workspace)
    let resume =
      action.kind === 'change' &&
      previous?.id === id &&
      previous.asset === workspace.selected?.asset
        ? previous.actor
        : undefined
    let committed = false
    let geometry: ReturnType<typeof rigBody.skin.sample> | undefined
    let lastSize: number | undefined
    const playback = actor && {
      advance(
        step: MakerPlaybackStep,
        current: MakerSelection = committed ? workspace : selection,
      ) {
        lifetime.throwIfAborted()
        if (!committed) check()
        if (
          (committed && active.get(workspace)?.actor !== actor) ||
          current.selected?.id !== id ||
          current.selected.asset !== asset
        )
          throw new Error('Mismatched Maker playback selection')
        // The live actor can keep advancing during asynchronous preparation.
        // Copy its latest completed step only when the replacement starts.
        if (resume) {
          actor.continueFrom(resume)
          resume = undefined
        }
        const controls = makerDynamicState(current)
        const frame = actor.advance({ ...makerShapeState(current), controls }, step)
        const size = Math.fround(controls.size)
        if (!geometry || lastSize !== size) {
          geometry = rigBody.skin.sample(size)
          lastSize = size
        }
        return { ...frame, body: geometry }
      },
      reset() {
        resume = undefined
        actor.reset()
      },
    }
    return {
      asset,
      selection,
      changed: candidate.changed,
      commit() {
        candidate.commit()
        committed = true
        if (actor) active.set(workspace, { id, asset, actor })
      },
      shape,
      expression,
      state,
      head,
      curves,
      headPose,
      bodySkin: rigBody.skin,
      playback,
      meshes,
      face,
      morph,
      eye,
      foreground,
      controls,
      tear: slots.tear === undefined ? undefined : head.renderers.get(slots.tear)!,
    }
  }

  return { skeleton, catalog, details, patterns, textures, settings, prepare }
}
