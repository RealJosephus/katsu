import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  makerGesture,
  makerInput,
  makerPercent,
  makerPosition,
  makerRange,
  makerSubmission,
  makerValue,
} from '../../../document/maker'
import type { Field, Workspace } from '../../../document/workspace'
import type { SliderLimits } from '../../../formats/kk/sliderUnlocker'
import type { MakerMessages } from '../../i18n/maker'

interface Props {
  workspace: Workspace
  field: Field
  reset: number
  label: string
  messages: MakerMessages
  limits: SliderLimits | undefined
  highlight: ((field?: string) => void) | undefined
}

type Drag = {
  id: number
  offset: number
  range: SliderLimits
  gesture: NonNullable<ReturnType<typeof makerGesture>>
}

function pointer(event: PointerEvent<HTMLDivElement>) {
  const box = event.currentTarget.getBoundingClientRect()
  return ((event.clientX - box.left) * 144) / box.width - 10
}

const f = Math.fround

export function ShapeSlider({
  workspace,
  field,
  label,
  reset,
  messages,
  limits,
  highlight,
}: Props) {
  const over = useRef(false)
  function leave() {
    if (!over.current) return
    over.current = false
    highlight?.()
  }
  const element = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const editing = useRef<ReturnType<Workspace['capture']> | null>(null)
  // Direct manipulation retains the expanded range until the next input or
  // reset. An external write or a history change rebinds the controller.
  const [retained, retain] = useState<{ revision: number; range: SliderLimits } | null>(null)
  const raw = makerValue(workspace, field)
  const range =
    drag.current?.range ??
    (retained?.revision === workspace.revision ? retained.range : makerRange(raw, limits))
  const { minimum, maximum } = range
  const value = makerPosition(raw, range)
  const normalized = (value - minimum) / (maximum - minimum)
  const percent = makerPercent(value, limits)

  function set(next: number, bounds: SliderLimits, keep: boolean) {
    const gesture = makerGesture(workspace, field, bounds)
    if (!gesture) return
    gesture.move(next)
    gesture.finish()
    retain(keep ? { revision: workspace.revision, range: bounds } : null)
  }

  function cancel() {
    const active = drag.current
    if (!active) return
    drag.current = null
    active.gesture.cancel()
    const node = element.current
    if (node?.hasPointerCapture(active.id)) node.releasePointerCapture(active.id)
  }

  useLayoutEffect(() => {
    function interrupted() {
      leave()
      cancel()
      editing.current = null
      setDraft(null)
    }
    window.addEventListener('blur', interrupted)
    window.addEventListener('pagehide', interrupted)
    return () => {
      leave()
      window.removeEventListener('blur', interrupted)
      window.removeEventListener('pagehide', interrupted)
      cancel()
    }
  }, [])

  useLayoutEffect(() => {
    const node = element.current!
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || !event.deltaY) return
      event.preventDefault()
      if (workspace.preview) return
      const lines = event.deltaY / (event.deltaMode === 0 ? 100 : event.deltaMode === 1 ? 3 : 1)
      set(f(value + f(lines / 100)), range, true)
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  })

  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    const t = Math.max(0, Math.min(1, f((pointer(event) - active.offset) / 124)))
    const { minimum, maximum } = active.range
    active.gesture.move(f(minimum + f(t * f(maximum - minimum))))
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || drag.current || workspace.preview) return
    event.preventDefault()
    const node = event.currentTarget
    node.focus({ preventScroll: true })
    const gesture = makerGesture(workspace, field, range)
    if (!gesture) return
    const delta = pointer(event) - 124 * normalized
    const hit = Math.abs(delta) <= 10
    drag.current = { id: event.pointerId, offset: hit ? delta : 0, gesture, range }
    node.setPointerCapture(event.pointerId)
    if (!hit) move(event)
  }

  function submit() {
    const session = editing.current
    editing.current = null
    setDraft(null)
    if (!session || !workspace.accepts(session) || draft === null) return
    const next = makerSubmission(draft, limits)
    set(next, makerRange(next, limits), false)
  }

  return (
    <div className="kk-row" role="group" aria-label={label}>
      <span className="kk-label">{label}</span>
      <div
        className="kk-slider"
        role="slider"
        tabIndex={0}
        ref={element}
        aria-label={label}
        aria-valuemin={minimum * 100}
        aria-valuemax={maximum * 100}
        aria-valuenow={percent}
        onPointerEnter={(event) => {
          if (event.pointerType === 'touch' || !event.isPrimary) return
          over.current = true
          highlight?.(field.id)
        }}
        onPointerLeave={leave}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={(event) => {
          const active = drag.current
          if (!active || active.id !== event.pointerId || event.button !== 0) return
          drag.current = null
          active.gesture.finish()
          retain({ revision: workspace.revision, range: active.range })
        }}
        onPointerCancel={(event) => {
          if (event.pointerId === drag.current?.id) cancel()
        }}
        onLostPointerCapture={(event) => {
          if (event.pointerId === drag.current?.id) cancel()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') cancel()
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          event.stopPropagation()
          const step = f(f(maximum - minimum) * f(0.1))
          set(f(value + (event.key === 'ArrowRight' ? step : -step)), range, true)
        }}
      >
        <span className="kk-track" />
        <span className="kk-fill" style={{ width: 10 + 124 * normalized }} />
        <span className="kk-thumb" style={{ left: 124 * normalized }} />
      </div>
      <input
        className="kk-number"
        aria-label={messages.percentage(label)}
        inputMode="numeric"
        value={draft ?? String(percent)}
        autoComplete="off"
        spellCheck={false}
        onFocus={(event) => {
          editing.current = workspace.capture()
          event.currentTarget.select()
        }}
        onChange={(event) => setDraft(makerInput(event.currentTarget.value, limits))}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') editing.current = null
          if (event.key === 'Escape' || event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          }
        }}
        onBlur={submit}
      />
      <button
        className="kk-reset"
        type="button"
        onClick={() => set(reset, makerRange(reset, limits), false)}
      >
        {messages.reset}
      </button>
    </div>
  )
}
