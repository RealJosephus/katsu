import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  makerGesture,
  makerInput,
  makerPercent,
  makerFieldRange,
  makerSliderState,
  makerSubmission,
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

const shapeTrack = { width: 144, origin: 10, travel: 124, radius: 10, fill: 124 }
const expressionTrack = { width: 160, origin: 5, travel: 150, radius: 8, fill: 145 }
const f = Math.fround

function useSlider(
  {
    workspace,
    field,
    label,
    limits,
    highlight,
  }: Pick<Props, 'workspace' | 'field' | 'label' | 'limits' | 'highlight'>,
  track: typeof shapeTrack,
  wheelEnabled: boolean,
  interrupt?: () => void,
) {
  function pointer(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    return ((event.clientX - box.left) * track.width) / box.width - track.origin
  }
  const over = useRef(false)
  function leave() {
    if (!over.current) return
    over.current = false
    highlight?.()
  }
  const element = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  // Direct manipulation retains the expanded range until the next input or
  // reset. An external write or a history change rebinds the controller.
  const [retained, retain] = useState<{ revision: number; range: SliderLimits } | null>(null)
  const { range, displayed: value } = makerSliderState(
    workspace,
    field,
    limits,
    drag.current?.range ?? (retained?.revision === workspace.revision ? retained.range : undefined),
  )
  const { minimum, maximum } = range
  const normalized = (value - minimum) / (maximum - minimum)
  const percent = makerPercent(value, limits)

  function step(next: number) {
    const gesture = makerGesture(workspace, field, range)
    if (!gesture) return
    gesture.move(next)
    gesture.finish()
    retain({ revision: workspace.revision, range })
  }

  function assign(next: number) {
    if (workspace.preview || !workspace.selected?.asset.fields.includes(field)) return
    // An explicit numeric edit or reset can replace an outlier even when
    // its clipped thumb is already at the requested endpoint.
    workspace.commitFields([{ field: field.id, value: next }])
    retain({ revision: workspace.revision, range: makerFieldRange(field, next, limits) })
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
      interrupt?.()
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
    if (!wheelEnabled) return
    const node = element.current!
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || !event.deltaY) return
      event.preventDefault()
      if (workspace.preview) return
      const lines = event.deltaY / (event.deltaMode === 0 ? 100 : event.deltaMode === 1 ? 3 : 1)
      step(f(value + f(lines / 100)))
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  })

  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    const t = Math.max(0, Math.min(1, f((pointer(event) - active.offset) / track.travel)))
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
    const delta = pointer(event) - track.travel * normalized
    const hit = Math.abs(delta) <= track.radius
    drag.current = { id: event.pointerId, offset: hit ? delta : 0, gesture, range }
    node.setPointerCapture(event.pointerId)
    if (!hit) move(event)
  }

  const slider = (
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
        const amount = f(f(maximum - minimum) * f(0.1))
        step(f(value + (event.key === 'ArrowRight' ? amount : -amount)))
      }}
    >
      <span className="kk-track" />
      <span className="kk-fill" style={{ width: 10 + track.fill * normalized }} />
      <span
        className="kk-thumb"
        style={{ left: track.origin - track.radius + track.travel * normalized }}
      />
    </div>
  )
  return { slider, percent, assign }
}

export function ExpressionSlider({
  workspace,
  field,
  label,
  wheel,
}: Pick<Props, 'workspace' | 'field' | 'label'> & { wheel: boolean }) {
  const { slider } = useSlider(
    { workspace, field, label, limits: undefined, highlight: undefined },
    expressionTrack,
    wheel,
  )
  return (
    <>
      <span>{label}</span>
      {slider}
    </>
  )
}

export function ShapeSlider(props: Props) {
  const { workspace, label, reset, messages, limits } = props
  const [draft, setDraft] = useState<string | null>(null)
  const editing = useRef<ReturnType<Workspace['capture']> | null>(null)
  const { slider, percent, assign } = useSlider(props, shapeTrack, true, () => {
    editing.current = null
    setDraft(null)
  })
  function submit() {
    const session = editing.current
    editing.current = null
    setDraft(null)
    if (!session || !workspace.accepts(session) || draft === null) return
    const next = makerSubmission(draft, limits)
    assign(next)
  }

  return (
    <div className="kk-row" role="group" aria-label={label}>
      <span className="kk-label">{label}</span>
      {slider}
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
      <button className="kk-reset" type="button" onClick={() => assign(reset)}>
        {messages.reset}
      </button>
    </div>
  )
}
