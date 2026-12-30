import type { MakerCurves } from '../../../assets/makerCurves'
import { makerShapeState } from '../../../document/maker'
import type { Asset, Workspace } from '../../../document/workspace'
import { createMakerRenderer, type MakerMesh } from '../../../gpu/maker'
import { createMakerPose, type MakerNode, type BodyResponse } from '../../../scene/makerPose'

/** One assembled character. Each binding belongs to the source it was
 * resolved from. A replacement must provide its own assembly and materials. */
export interface MakerModel {
  readonly asset: Asset
  readonly nodes: readonly MakerNode[]
  readonly curves: MakerCurves
  readonly calibration: readonly BodyResponse[]
  readonly meshes: readonly MakerMesh[]
  readonly clip: Float32Array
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
  const canvas = document.createElement('canvas')
  canvas.width = 1296
  canvas.height = 1080
  Object.assign(canvas.style, {
    position: 'absolute',
    top: '0',
    left: '32.5%',
    width: '67.5%',
    height: 'auto',
    pointerEvents: 'none',
  })
  const context = canvas.getContext('webgpu')
  if (!context) throw new Error('Maker requires a WebGPU canvas')
  const format = navigator.gpu.getPreferredCanvasFormat()
  const renderer = await createMakerRenderer(device, format, model.meshes, signal)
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
  function render() {
    pending = 0
    if (stopped) return
    if (workspace.selected?.asset !== model.asset) {
      previous = undefined
      canvas.hidden = true
      return
    }
    const next = makerShapeState(workspace)
    if (
      previous &&
      previous.widthLast === next.widthLast &&
      next.values.every((v, i) => previous!.values[i] === v)
    )
      return
    const { world } = pose(next.values, next.widthLast)
    renderer.draw(context!.getCurrentTexture(), model.clip, world)
    canvas.hidden = false
    frames++
    previous = next
  }
  function changed() {
    if (workspace.selected?.asset !== model.asset) {
      canvas.hidden = true
      previous = undefined
    }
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
    render()
    unsubscribe = workspace.subscribe(changed)
    signal.addEventListener('abort', destroy, { once: true })
    void device.lost.then((info) => fail(new Error('Maker device lost: ' + info.message)))
    return {
      canvas,
      destroy,
      get frames() {
        return frames
      },
    }
  } catch (error) {
    destroy()
    throw error
  }
}
