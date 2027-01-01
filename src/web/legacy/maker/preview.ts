import type { EyeTexture } from '../../../assets/makerEyes'
import type { MakerTexture } from '../../../assets/makerTextures'
import type { ForegroundSettings } from '../../../formats/kk/foreground'
import { bindForegroundControls } from '../../../document/makerForeground'
import { bindPupilControls } from '../../../document/makerPupils'
import type { PupilTransforms } from '../../../scene/makerPupils'
import type { MakerPatternCatalog } from '../../../assets/makerPatterns'
import { bindMakerEyes, type EyeSelection } from '../../../scene/makerEyes'
import { createMakerLight } from '../../../scene/makerLight'
import type { MakerDirectLight } from '../../../scene/makerEyeLight'
import type { MakerEnvironment } from '../../../scene/makerHair'
import { mountCameraSlots, type MakerCamOptions } from './slots'
import { makerClip, makerCameraPosition, type MakerCamera } from '../../../scene/makerCamera'
import { bindMakerCamera } from './camera'
import { bindPreviewSkin } from './skinColors'
import { bindPreviewSkinLighting } from './skinLighting'
import type { MakerSkinDetails } from './skinDetails'
import { bindPreviewGarments, type GarmentBinding } from './garmentColors'
import { bindPreviewLook, type MakerTracking } from './look'
import type { SliderHighlight } from '../../../formats/kk/sliderHighlight'
import type { MakerCurves } from '../../../assets/makerCurves'
import { makerExpressionState, makerShapeState } from '../../../document/maker'
import {
  bindMakerFace,
  bindMakerPatterns,
  createMakerBlink,
  faceAmounts,
  type MakerFaceRig,
  type FaceDelta,
} from '../../../scene/makerFace'
import type { Asset, Workspace } from '../../../document/workspace'
import { createMakerRenderer, type MakerMesh } from '../../../gpu/maker'
import { createMakerPose, type MakerNode, type BodyResponse } from '../../../scene/makerPose'

/** One assembled character. Each binding belongs to the source it was
 * resolved from. A replacement must provide its own assembly and materials. */
export type MakerModel = (
  | { readonly camera: MakerCamera; readonly clip?: never; readonly slots?: MakerCamOptions }
  | { readonly camera?: never; readonly clip: Float32Array; readonly slots?: never }
) & {
  readonly asset: Asset
  readonly nodes: readonly MakerNode[]
  readonly curves: MakerCurves
  readonly calibration: readonly BodyResponse[]
  readonly meshes: readonly MakerMesh[]
  readonly face?: MakerFaceRig
  /** Enable when both live skin bases and the upper eyeline pair are bound. */
  readonly skinColors?: boolean
  /** Resolve detail, gloss and body lines from the selected character. */
  readonly skinLighting?: boolean
  readonly skinDetails?: MakerSkinDetails
  /** Map the active outfit's clothing parts to their assembled materials. */
  readonly garmentColors?: readonly GarmentBinding[]
  /** Resolved main images keyed by card ID. The empty pattern maps to null. */
  readonly garmentPatterns?: ReadonlyMap<number, MakerTexture | null>
  readonly eyes?: {
    readonly catalog: MakerPatternCatalog
    readonly textures: ReadonlyMap<string, EyeTexture>
    readonly lighting?: MakerEnvironment & { readonly color: MakerDirectLight['color'] }
    /** Omit for a frozen assembly. Null means the host has no Etc object. */
    readonly foreground?: ForegroundSettings | null
    /** Captured alongside the left and vertical rates in the face rig. */
    readonly rightHorizontal?: number
    readonly tracking?: MakerTracking
    readonly shaking?: boolean
  }
  readonly highlights?: {
    readonly settings: SliderHighlight
    readonly bindings: ReadonlyMap<string, readonly number[]>
  }
}

/** The host owns the device. Pose edits, including uncommitted drags, are
 * coalesced once per display frame without replacing the mounted menus. */
export async function mountMakerPreview(
  host: HTMLElement,
  workspace: Workspace,
  model: MakerModel,
  device: GPUDevice,
  signal: AbortSignal,
  onError: (error: unknown) => void,
) {
  signal.throwIfAborted()
  if (workspace.selected?.asset !== model.asset) throw new Error('Unbound Maker selection')
  if (model.garmentPatterns && !model.garmentColors)
    throw new Error('Missing Maker garment targets')
  if (model.skinDetails && !model.skinLighting)
    throw new Error('Missing Maker skin lighting targets')
  const pose = createMakerPose(model.nodes, model.curves, model.calibration)
  const face = model.face
  const evaluate = face && bindMakerFace(face, model.meshes)
  const blink = face && createMakerBlink(face.data.blink)
  let lastFace: ReadonlyMap<number, FaceDelta> | undefined
  let expression = face && makerExpressionState(workspace)
  const eyes = model.eyes && bindMakerEyes(model.meshes, model.eyes.catalog.eyes)
  if (eyes && model.eyes) {
    if (!face || !model.camera || eyes.iris.some((i) => !model.meshes[i]!.iris))
      throw new Error('Incomplete Maker eye assembly')
    for (const pattern of model.eyes.catalog.eyes) {
      if (
        (pattern.overlay && model.eyes.textures.get(pattern.overlay.name)?.repeat !== false) ||
        (pattern.special && model.eyes.textures.get(pattern.special.texture.name)?.repeat !== true)
      )
        throw new Error('Missing or incompatible Maker eye texture')
    }
  }
  let lastEye: EyeSelection | undefined
  const patterns =
    face && expression && bindMakerPatterns(face, model.meshes.length, expression, eyes)
  const controls =
    model.eyes?.foreground !== undefined
      ? bindForegroundControls(model.asset, model.eyes.foreground)
      : undefined
  const lighting = model.eyes?.lighting
  if (controls || lighting) eyes!.checkForeground(model.meshes.map((mesh) => mesh.surfaces))
  let foreground = controls?.select(workspace, patterns!.eye!.pattern)
  let lastForeground: typeof foreground
  const look =
    model.eyes?.tracking &&
    bindPreviewLook(workspace, model.asset, model.nodes, model.eyes.tracking)
  if (face && !face.gaze && !look) throw new Error('Missing Maker gaze binding')
  const frozen =
    model.eyes?.rightHorizontal !== undefined && face?.gaze
      ? {
          left: face.gaze.horizontal,
          right: model.eyes.rightHorizontal,
          vertical: face.gaze.vertical,
        }
      : undefined
  const pupilControls =
    eyes && (look || frozen)
      ? bindPupilControls(model.asset, eyes.iris, model.eyes?.shaking)
      : undefined
  let lastPupils: ReadonlyMap<number, PupilTransforms> | undefined
  let materialTime: number | undefined
  const sceneStart = performance.now()
  let blendTime = sceneStart
  const canvas = document.createElement('canvas')
  canvas.width = 1296
  canvas.height = 1080
  Object.assign(canvas.style, {
    position: 'absolute',
    top: '0',
    left: '32.5%',
    width: '67.5%',
    height: 'auto',
    pointerEvents: model.camera ? 'auto' : 'none',
    touchAction: model.camera ? 'none' : 'auto',
  })
  const context = canvas.getContext('webgpu')
  if (!context) throw new Error('Maker requires a WebGPU canvas')
  const format = navigator.gpu.getPreferredCanvasFormat()
  const skinColors = model.skinColors
    ? bindPreviewSkin(model.asset, workspace, model.meshes)
    : undefined
  const painted = skinColors?.meshes ?? model.meshes
  const skinLighting = model.skinLighting
    ? bindPreviewSkinLighting(model.asset, workspace, painted, model.skinDetails)
    : undefined
  const meshes = skinLighting?.meshes ?? painted
  const garmentColors = model.garmentColors
    ? bindPreviewGarments(
        model.asset,
        workspace,
        meshes,
        model.garmentColors,
        model.garmentPatterns,
      )
    : undefined
  const renderer = await createMakerRenderer(
    device,
    format,
    garmentColors?.meshes ?? meshes,
    signal,
    model.eyes?.textures,
    lighting,
  )
  const settings = model.highlights?.settings
  let camera = model.camera
  let lastCamera: MakerCamera | undefined
  let direct: MakerDirectLight | undefined
  const eyeLight =
    lighting &&
    createMakerLight(() => {
      direct = undefined
      schedule()
    })
  let navigation: ReturnType<typeof bindMakerCamera> | undefined
  let slots: ReturnType<typeof mountCameraSlots> | undefined
  let hover: string | undefined
  let lastHover: string | undefined
  let shape: ReturnType<typeof pose> | undefined
  let lastWorld: readonly Float64Array[] | undefined
  let pending = 0,
    stopped = false,
    frames = 0
  let previous: ReturnType<typeof makerShapeState> | undefined
  let unsubscribe: (() => void) | undefined
  function destroy() {
    if (stopped) return
    stopped = true
    cancelAnimationFrame(pending)
    unsubscribe?.()
    slots?.destroy()
    navigation?.destroy()
    signal.removeEventListener('abort', destroy)
    renderer.destroy()
    context?.unconfigure()
    canvas.remove()
  }
  function fail(error: unknown) {
    if (stopped) return
    destroy()
    onError(error)
  }
  let dirty = true
  function render() {
    pending = 0
    if (stopped) return
    if (workspace.selected?.asset !== model.asset) {
      previous = undefined
      slots?.setBound(false)
      canvas.hidden = true
      return
    }
    const skinChanged = (dirty || !previous) && skinColors?.apply(renderer)
    const lightingChanged = (dirty || !previous) && skinLighting?.apply(renderer)
    const garmentChanged = (dirty || !previous) && garmentColors?.apply(renderer)
    const next = dirty || !previous ? makerShapeState(workspace) : previous
    dirty = false
    const unchanged =
      previous === next ||
      (previous &&
        previous.widthLast === next.widthLast &&
        next.values.every((v, i) => previous!.values[i] === v))
    if (!unchanged || !shape) shape = pose(next.values, next.widthLast)
    const now = performance.now()
    const position = camera && makerCameraPosition(camera)
    const tracking = position ? look?.advance(shape, position, now) : undefined
    const world = tracking?.world ?? shape.world
    const rates = tracking?.material ?? frozen
    const pupils =
      rates &&
      pupilControls?.select(
        workspace,
        rates,
        materialTime === undefined ? 0 : (now - materialTime) / 1000,
      )
    materialTime = now
    if (look?.active || pupilControls?.shaking) schedule()
    let deltas: ReadonlyMap<number, FaceDelta> | undefined
    if (face && expression && evaluate && blink && patterns) {
      const rate = expression.blink ? blink(now / 1000) : 1
      const gaze = rates ? { horizontal: rates.left, vertical: rates.vertical } : face.gaze!
      deltas = evaluate(
        faceAmounts(face.data.correction, gaze, expression, rate),
        patterns.advance((now - blendTime) / 1000),
      )
      blendTime = now
      if (expression.blink || patterns.active || patterns.eye?.animated) schedule()
    }
    const eye = patterns?.eye
    const rotating = renderer.hasAnimatedItems(patterns?.hidden, eye)
    if (rotating) schedule()
    if (
      !skinChanged &&
      !lightingChanged &&
      !garmentChanged &&
      !rotating &&
      !eye?.animated &&
      eye === lastEye &&
      foreground === lastForeground &&
      pupils === lastPupils &&
      world === lastWorld &&
      lastHover === hover &&
      lastCamera === camera &&
      (!lighting || direct) &&
      lastFace === deltas
    )
      return
    const targets = hover && model.highlights?.bindings.get(hover)
    if (eyeLight && lighting && camera && (!direct || lastCamera !== camera)) {
      direct = { color: lighting.color, toLight: eyeLight.frame(camera).toLight }
    }
    renderer.draw(
      context!.getCurrentTexture(),
      camera ? makerClip(camera) : model.clip!,
      world,
      settings?.enabled && targets ? { targets, color: settings.color } : undefined,
      deltas,
      patterns?.hidden,
      eye && position
        ? {
            selection: eye,
            seconds: blendTime / 1000,
            ...(pupils && { pupils }),
          }
        : undefined,
      foreground,
      direct,
      position && { position, seconds: (now - sceneStart) / 1000 },
    )
    lastEye = eye
    lastWorld = world
    lastForeground = foreground
    lastPupils = pupils
    lastFace = deltas
    lastCamera = camera
    lastHover = hover
    slots?.setBound(true)
    canvas.hidden = false
    frames++
    previous = next
  }
  function changed() {
    dirty = true
    if (workspace.selected?.asset !== model.asset) {
      slots?.setBound(false)
      canvas.hidden = true
      navigation?.cancel()
      look?.suspend()
      materialTime = undefined
      hover = undefined
      previous = undefined
    } else if (patterns) {
      // Record each request even when multiple edits share one display frame.
      expression = makerExpressionState(workspace)
      if (!patterns.active) blendTime = performance.now()
      patterns.select(expression)
      foreground = controls?.select(workspace, patterns.eye!.pattern)
      look?.changed(performance.now())
    }
    schedule()
  }
  function schedule() {
    if (!pending && !stopped)
      pending = requestAnimationFrame(() => {
        try {
          render()
        } catch (error) {
          fail(error)
        }
      })
  }
  try {
    signal.throwIfAborted()
    context.configure({ device, format, alphaMode: 'premultiplied' })
    host.append(canvas)
    if (camera) {
      navigation = bindMakerCamera(canvas, camera, (next) => {
        camera = next
        changed()
      })
      if (model.slots)
        slots = mountCameraSlots(host, model.slots, () => camera!, navigation.restore, onError)
    }
    render()
    unsubscribe = workspace.subscribe(changed)
    signal.addEventListener('abort', destroy, { once: true })
    void device.lost.then((info) => fail(new Error('Maker device lost: ' + info.message)))
    return {
      eyeLight,
      skinColors: skinColors?.fields,
      skinLighting: skinLighting?.fields,
      skinDetails: skinLighting?.details,
      garmentColors: garmentColors?.fields,
      garmentPatterns: garmentColors?.patterns,
      eyeMenu: model.eyes?.catalog.eyes,
      foreground: controls?.fields,
      pupils: pupilControls?.fields,
      shaking: pupilControls?.shaking,
      tracking: look?.fields,
      canvas,
      destroy,
      setCameraPanel(enabled: boolean) {
        slots?.setEnabled(enabled)
      },
      setCoverCapture(enabled: boolean) {
        slots?.setCoverCapture(enabled)
      },
      async flushCameras() {
        await slots?.flush()
      },
      highlight(field?: string) {
        if (!settings?.enabled || stopped || workspace.selected?.asset !== model.asset) return
        const next = field && model.highlights?.bindings.has(field) ? field : undefined
        if (hover === next) return
        hover = next
        changed()
      },
      get camera() {
        return camera
      },
      get frames() {
        return frames
      },
    }
  } catch (error) {
    destroy()
    throw error
  }
}
