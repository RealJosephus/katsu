import { useLayoutEffect, useRef, useId, type ReactNode } from 'react'
import { makerDirection } from './navigation'

const overview = {
  height: 952,
  travel: 932,
  minimum: 20,
  inset: 0,
  handleInset: 0,
  wheel: 50,
  elastic: true,
}
const dropdown = {
  height: 512,
  travel: 484,
  minimum: 22,
  inset: 3,
  handleInset: 1,
  wheel: 20,
  elastic: false,
}
const clamp = (x: number, maximum: number) => Math.max(0, Math.min(x, maximum))

type Drag = {
  pointer: number
  kind: 'track' | 'handle' | 'content'
  y: number
  start: number
  last: number
  moved: boolean
}

function bind(
  view: HTMLElement,
  bar: HTMLElement,
  length: number,
  memory: Map<string, number>,
  key: string,
  profile: typeof overview,
) {
  const { height, travel, minimum, inset, elastic } = profile
  const inner = view.firstElementChild as HTMLElement
  const handle = bar.firstElementChild as HTMLElement
  const maximum = length - height
  let offset = clamp(memory.get(key) ?? 0, maximum),
    speed = 0,
    frame = 0,
    last = 0
  let drag: Drag | undefined
  let suppressClick = false
  const y = (pointer: PointerEvent) => {
    const rect = view.getBoundingClientRect()
    return ((pointer.clientY - rect.top) * height) / rect.height
  }
  function show(next: number) {
    const limit = clamp(next, maximum)
    offset = elastic ? next : limit
    if (!elastic && limit !== next) speed = 0
    const size = minimum + (travel * Math.max(0, height - Math.abs(offset - limit))) / length
    memory.set(key, limit)
    inner.style.transform = 'translateY(' + -offset + 'px)'
    handle.style.height = size + 'px'
    handle.style.top = profile.handleInset + ((travel + minimum - size) * limit) / maximum + 'px'
    bar.setAttribute('aria-valuenow', String(Math.round(limit)))
  }
  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    speed = 0
  }
  function schedule() {
    if (frame) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
  function tick(now: number) {
    frame = 0
    const dt = Math.max(0.001, Math.min(0.1, (now - last) / 1000))
    last = now
    const target = clamp(offset, maximum)
    if (drag?.kind === 'track') {
      const size = minimum + (travel * height) / length
      const top = inset + ((travel + minimum - size) * target) / maximum
      const sign = drag.y < top ? -1 : drag.y > top + size ? 1 : 0
      if (!sign) return
      show(clamp(offset + (sign * maximum * height) / length, maximum))
    } else if (drag) return
    else if (target !== offset) {
      // Critically damped return with the ScrollRect's 0.1 s smoothing time.
      const distance = offset - target
      const x = 20 * dt
      const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
      const delta = (speed + 20 * distance) * dt
      speed = (speed - 20 * delta) * decay
      const next = (distance + delta) * decay
      if (Math.abs(next) < 0.01 || distance * next < 0) {
        stop()
        show(target)
        return
      }
      show(target + next)
    } else {
      speed *= 0.135 ** dt
      if (Math.abs(speed) < 1) {
        stop()
        return
      }
      show(offset + speed * dt)
    }
    frame = requestAnimationFrame(tick)
  }
  function wheel(e: WheelEvent) {
    if (e.ctrlKey || e.defaultPrevented || drag) return
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    if (!delta) return
    e.preventDefault()
    stop()
    show(offset + (profile.wheel * delta) / (e.deltaMode === 0 ? 100 : e.deltaMode === 1 ? 3 : 1))
    if (offset !== clamp(offset, maximum)) schedule()
  }
  function down(e: PointerEvent) {
    suppressClick = false
    if (drag || !e.isPrimary || e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('.kk-slider,input')) return
    const kind = bar.contains(target) ? (target === handle ? 'handle' : 'track') : 'content'
    stop()
    drag = { pointer: e.pointerId, kind, y: y(e), start: offset, last: e.timeStamp, moved: false }
    if (kind !== 'content') {
      e.preventDefault()
      bar.focus({ preventScroll: true })
      bar.setPointerCapture(e.pointerId)
      if (kind === 'track') schedule()
    }
  }
  function move(e: PointerEvent) {
    if (!drag || drag.pointer !== e.pointerId) return
    const dy = y(e) - drag.y
    if (drag.kind === 'track') {
      drag.y = y(e)
      schedule()
      return
    }
    if (!drag.moved && Math.abs(dy) < 5) return
    if (!drag.moved && drag.kind === 'content') view.setPointerCapture(e.pointerId)
    drag.moved = true
    if (drag.kind === 'handle') {
      show(clamp(drag.start + (dy * length) / travel, maximum))
      return
    }
    suppressClick = true
    const next = drag.start - dy
    const limit = clamp(next, maximum)
    const over = next - limit
    const rubber = !elastic
      ? 0
      : height * (1 - 1 / (1 + (0.55 * Math.abs(over)) / height)) * Math.sign(over)
    const dt = Math.max(0.001, (e.timeStamp - drag.last) / 1000)
    speed += Math.min(1, 10 * dt) * ((limit + rubber - offset) / dt - speed)
    drag.last = e.timeStamp
    show(limit + rubber)
  }
  function release(e?: PointerEvent) {
    if (!drag || (e && e.pointerId !== drag.pointer)) return
    if (!e || e.type !== 'pointerup') speed = 0
    else speed *= Math.max(0, 1 - (e.timeStamp - drag.last) / 100)
    drag = undefined
    schedule()
  }
  function block(e: MouseEvent) {
    if (suppressClick && e.detail) {
      e.preventDefault()
      e.stopPropagation()
      suppressClick = false
    }
  }
  function focus(e: FocusEvent) {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.kk-row')
    if (!row || drag) return
    const top = row.offsetTop
    if (top < offset || top + 36 > offset + height) {
      stop()
      show(clamp(top < offset ? top : top + 36 - height, maximum))
    }
  }
  function keys(e: KeyboardEvent) {
    const key = makerDirection(e)
    if (key !== 'ArrowDown' && key !== 'ArrowUp') return
    e.preventDefault()
    e.stopPropagation()
    stop()
    // Both vertical scrollbars have numberOfSteps = 0. Each move traverses
    // one tenth of the normalized range, independent of the handle size.
    show(clamp(offset + (key === 'ArrowDown' ? 1 : -1) * maximum * 0.1, maximum))
  }
  const events = new AbortController()
  const options = { signal: events.signal }
  const panel = view.parentElement!
  panel.addEventListener('wheel', wheel, { ...options, passive: false })
  panel.addEventListener('pointerdown', down, options)
  panel.addEventListener('click', block, { ...options, capture: true })
  window.addEventListener('pointermove', move, options)
  window.addEventListener('pointerup', release, options)
  window.addEventListener('pointercancel', release, options)
  window.addEventListener('blur', () => release(), options)
  bar.addEventListener('keydown', keys, options)
  view.addEventListener('focusin', focus, options)
  show(offset)
  return () => {
    events.abort()
    stop()
  }
}

export function MakerScroll({
  length,
  memory,
  name,
  label,
  variant = 'overview',
  children,
}: {
  length: number
  memory: Map<string, number>
  name: string
  label: string
  variant?: 'overview' | 'dropdown'
  children: ReactNode
}) {
  const profile = variant === 'dropdown' ? dropdown : overview
  const id = useId()
  const view = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(
    () => bind(view.current!, bar.current!, length, memory, name, profile),
    [length, memory, name, profile],
  )
  return (
    <>
      <div className="kk-viewport" ref={view} id={id}>
        <div className="kk-content">{children}</div>
      </div>
      <div
        className="kk-scroll"
        ref={bar}
        role="scrollbar"
        aria-controls={id}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={length - profile.height}
        tabIndex={0}
      >
        <div />
      </div>
    </>
  )
}
