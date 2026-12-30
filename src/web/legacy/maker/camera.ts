import { makerDrag, makerZoom, type MakerCamera } from '../../../scene/makerCamera'

interface Contact {
  x: number
  y: number
  touch: boolean
}

/** Capture only gestures starting inside the character viewport. Camera motion
 * is independent of the card's editable fields and its undo history. */
export function bindMakerCamera(
  canvas: HTMLCanvasElement,
  initial: MakerCamera,
  changed: (view: MakerCamera) => void,
) {
  let view = initial,
    start = initial
  const contacts = new Map<number, Contact>()
  const control = new AbortController()
  const { signal } = control
  function update(next: MakerCamera) {
    if (view === next) return
    view = next
    changed(next)
  }
  function release() {
    const ids = Array.from(contacts.keys())
    contacts.clear()
    for (const id of ids) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
  }
  function cancel() {
    if (!contacts.size) return
    release()
    update(start)
  }
  function down(e: PointerEvent) {
    const touch = e.pointerType === 'touch'
    if (!touch && !(e.buttons & 7)) return
    if (contacts.size >= 2 || (contacts.size && (!touch || !contacts.values().next().value?.touch)))
      return
    if (!contacts.size) start = view
    canvas.setPointerCapture(e.pointerId)
    contacts.set(e.pointerId, { x: e.clientX, y: e.clientY, touch })
    e.preventDefault()
  }
  function move(e: PointerEvent) {
    const contact = contacts.get(e.pointerId)
    if (!contact) return
    const width = canvas.getBoundingClientRect().width
    if (!width || canvas.hidden) {
      cancel()
      return
    }
    const dx = e.clientX - contact.x,
      dy = e.clientY - contact.y
    if (!dx && !dy) return
    const scale = canvas.width / width
    const other =
      contacts.size === 2 ? Array.from(contacts.values()).find((p) => p !== contact) : undefined
    if (other) {
      const before = Math.hypot(contact.x - other.x, contact.y - other.y)
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y)
      const pan = makerDrag(view, 4, (dx * scale) / 2, (dy * scale) / 2)
      update(
        before >= 1 && after >= 1 ? { ...pan, distance: (pan.distance * before) / after } : pan,
      )
    } else {
      update(makerDrag(view, contact.touch ? 1 : e.buttons, dx * scale, dy * scale))
    }
    contact.x = e.clientX
    contact.y = e.clientY
  }
  function wheel(e: WheelEvent) {
    if (canvas.hidden || e.ctrlKey) return
    e.preventDefault()
    if (contacts.size || !e.deltaY) return
    update(makerZoom(view, e.deltaY / (e.deltaMode === 0 ? 100 : e.deltaMode === 1 ? 3 : 1)))
  }
  function lost(e: PointerEvent) {
    if (contacts.has(e.pointerId)) cancel()
  }
  canvas.addEventListener('pointerdown', down, { signal })
  canvas.addEventListener('pointermove', move, { signal })
  canvas.addEventListener('pointerup', (e) => contacts.delete(e.pointerId), { signal })
  canvas.addEventListener('pointercancel', lost, { signal })
  canvas.addEventListener('lostpointercapture', lost, { signal })
  canvas.addEventListener('wheel', wheel, { passive: false, signal })
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
  canvas.addEventListener('auxclick', (e) => e.preventDefault(), { signal })
  window.addEventListener('blur', cancel, { signal })
  window.addEventListener('pagehide', cancel, { signal })
  return {
    cancel,
    restore(camera: MakerCamera) {
      release()
      update(camera)
    },
    destroy() {
      control.abort()
      release()
    },
  }
}
