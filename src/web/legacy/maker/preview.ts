import { mountCameraSlots, type MakerCamOptions } from './slots'
import { makerClip, type MakerCamera } from '../../../scene/makerCamera'
import { bindMakerCamera } from './camera'
import type { SliderHighlight } from '../../../formats/kk/sliderHighlight'
import type { MakerCurves } from '../../../assets/makerCurves'
import { makerExpressionState, makerShapeState } from '../../../document/maker'
import {
  bindMakerFace,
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
  const pose = createMakerPose(model.nodes, model.curves, model.calibration)
  const face = model.face
  const evaluate = face && bindMakerFace(face, model.meshes)
  const blink = face && createMakerBlink(face.data.blink)
  let lastFace: ReadonlyMap<number, FaceDelta> | undefined
  let expression = face && makerExpressionState(workspace)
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
  const renderer = await createMakerRenderer(device, format, model.meshes, signal)
  const settings = model.highlights?.settings
  let camera = model.camera
  let lastCamera: MakerCamera | undefined
  let navigation: ReturnType<typeof bindMakerCamera> | undefined
  let slots: ReturnType<typeof mountCameraSlots> | undefined
  let hover: string | undefined
  let lastHover: string | undefined
  let world: readonly Float64Array[] | undefined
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
    if (dirty && face) expression = makerExpressionState(workspace)
    const next = dirty || !previous ? makerShapeState(workspace) : previous
    dirty = false
    let deltas: ReadonlyMap<number, FaceDelta> | undefined
    if (face && expression && evaluate && blink) {
      const rate = expression.blink ? blink(performance.now() / 1000) : 1
      deltas = evaluate(faceAmounts(face.data.correction, face.gaze, expression, rate))
      if (expression.blink) schedule()
    }
    const unchanged =
      previous === next ||
      (previous &&
        previous.widthLast === next.widthLast &&
        next.values.every((v, i) => previous!.values[i] === v))
    if (unchanged && lastHover === hover && lastCamera === camera && lastFace === deltas) return
    if (!unchanged || !world) world = pose(next.values, next.widthLast).world
    const targets = hover && model.highlights?.bindings.get(hover)
    renderer.draw(
      context!.getCurrentTexture(),
      camera ? makerClip(camera) : model.clip!,
      world,
      settings?.enabled && targets ? { targets, color: settings.color } : undefined,
      deltas,
    )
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
      hover = undefined
      previous = undefined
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
