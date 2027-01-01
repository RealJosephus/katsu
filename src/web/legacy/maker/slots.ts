import {
  editMakerCam,
  makerCamView,
  writeMakerShots,
  type MakerCam,
} from '../../../formats/kk/makerCam'
import type { MakerCamera } from '../../../scene/makerCamera'
import styles from './slots.css?inline'

// MakerCam supplies its own slot markings independently of the player scene.
const slotLabels = {
  title: 'MakerCam',
  saveMark: 'S',
  fewer: 'Remove camera slot',
  more: 'Add camera slot',
  save: (slot: number) => 'Save camera ' + slot,
  load: (slot: number) => 'Load camera ' + slot,
}

export interface MakerCamOptions {
  readonly profile: MakerCam
  readonly skin: Readonly<Record<'normal' | 'hover' | 'active' | 'box', Blob>>
  readonly messages?: { readonly language: string; readonly slots: typeof slotLabels }
  /** Write these settings to the selected profile. A missing JSON payload
   * means that only the visible count changed. Preserve the existing file. */
  readonly store: (change: { count: number; json?: string }) => void | Promise<void>
}

export function mountCameraSlots(
  host: HTMLElement,
  options: MakerCamOptions,
  current: () => MakerCamera,
  restore: (camera: MakerCamera) => void,
  report: (error: unknown) => void,
) {
  const labels = options.messages?.slots ?? slotLabels
  const { profile, skin } = options
  let committed = profile
  let active = profile.enabled,
    bound = true,
    capturing = false,
    stopped = false
  const root = document.createElement('div')
  root.className = 'kk-camera-layer'
  root.lang = options.messages?.language ?? 'en'
  const sheet = document.createElement('style')
  sheet.textContent = styles
  const panel = document.createElement('div')
  panel.className = 'kk-camera-slots'
  panel.setAttribute('role', 'group')
  panel.setAttribute('aria-label', labels.title)
  const urls = Object.entries(skin).map(([key, file]) => {
    const url = URL.createObjectURL(file)
    panel.style.setProperty('--slot-' + key, 'url("' + url + '")')
    return url
  })
  root.append(sheet, panel)
  host.append(root)
  function scale() {
    const sx = root.clientWidth / 1600,
      sy = root.clientHeight / 900
    const position = 'translate(' + profile.x * sx + 'px,' + profile.y * sy + 'px)'
    panel.style.transform = position + (profile.scaled ? ' scale(' + sx + ',' + sy + ')' : '')
  }
  const observer = new ResizeObserver(scale)
  observer.observe(root)
  scale()
  function visible() {
    const hidden = !bound || !active || (capturing && profile.hideOnCapture)
    if (root.hidden === hidden) return
    root.hidden = hidden
    if (!hidden) scale()
  }
  function load(index: number) {
    restore(makerCamView(committed, index, current()))
  }

  // Serialize writes so a slow save cannot overtake the next one. Recall
  // sees only durable slots. The view to save is sampled at button press.
  let pending = Promise.resolve()
  function change(action: number | 'add' | 'remove') {
    const view = current()
    pending = pending
      .then(async () => {
        const next = editMakerCam(committed, action, view)
        if (next === committed) return
        await options.store({
          count: next.count,
          ...(next.saved !== committed.saved && { json: writeMakerShots(next.saved) }),
        })
        const redraw = committed.count !== next.count
        committed = next
        if (redraw && !stopped) render()
      })
      .catch(report)
  }
  function button(text: string, label: string, callback: () => void, disabled = false) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = text
    button.setAttribute('aria-label', label)
    button.disabled = disabled
    button.addEventListener('click', callback)
    return button
  }
  function pair(top: HTMLButtonElement, bottom: HTMLButtonElement) {
    const group = document.createElement('div')
    group.append(top, bottom)
    panel.append(group)
  }
  function render() {
    panel.replaceChildren()
    const { count, swap } = committed
    for (let i = 0; i < count; i++) {
      const recall = button(String(i), labels.load(i), () => load(i))
      const save = button(labels.saveMark, labels.save(i), () => change(i))
      if (swap) pair(save, recall)
      else pair(recall, save)
    }
    pair(
      button('-', labels.fewer, () => change('remove'), count <= 2),
      button('+', labels.more, () => change('add'), count >= 10),
    )
  }
  if (!profile.passThrough) panel.style.pointerEvents = 'auto'
  if (profile.startup >= 0 && profile.startup < profile.count) load(profile.startup)
  visible()
  render()
  return {
    setBound(value: boolean) {
      bound = value
      visible()
    },
    setEnabled(enabled: boolean) {
      active = enabled
      visible()
    },
    setCoverCapture(enabled: boolean) {
      capturing = enabled
      visible()
    },
    flush() {
      return pending
    },
    destroy() {
      stopped = true
      observer.disconnect()
      root.remove()
      for (const url of urls) URL.revokeObjectURL(url)
    },
  }
}
