import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { makerValue } from '../../../document/maker'
import type { Field, Workspace } from '../../../document/workspace'
import type { MakerMessages } from '../../i18n/maker'
import { MakerScroll } from './scroll'
import { makerDirection } from './navigation'

type Pattern = keyof MakerMessages['patterns']

/** Measure at the native maximum, before the canvas transform. */
function Caption({ text, size }: { text: string; size: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    node.style.fontSize = size + 'px'
    const ratio = node.clientWidth / node.scrollWidth
    if (ratio < 1) node.style.fontSize = Math.max(10, Math.floor(size * ratio * 20) / 20) + 'px'
  }, [text, size])
  return <span ref={ref}>{text}</span>
}

function Choices({
  selected,
  title,
  choices,
  pick,
}: {
  selected: number
  title: string
  choices: readonly string[]
  pick: (value: number) => void
}) {
  const [memory] = useState(() => new Map<string, number>())
  const length = choices.length * 28
  const tall = length > 512
  const height = (length - 4) / choices.length
  const rows = (
    <div className="kk-options" style={{ height: length }}>
      {choices.map((text, index) => (
        <button
          type="button"
          role="option"
          key={index}
          tabIndex={-1}
          aria-selected={selected === index}
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse' && !event.buttons)
              event.currentTarget.focus({ preventScroll: true })
          }}
          onClick={() => pick(index)}
          style={{ height }}
        >
          <Caption text={text} size={Math.floor((height - 7) * 20) / 20} />
        </button>
      ))}
    </div>
  )
  return tall ? (
    <MakerScroll name="patterns" variant="dropdown" label={title} length={length} memory={memory}>
      {rows}
    </MakerScroll>
  ) : (
    rows
  )
}

export function PatternDropdown({
  workspace,
  field,
  menu,
  kind,
  messages,
}: {
  workspace: Workspace
  field: Field
  menu: readonly { readonly id: number; readonly label: string }[]
  kind: Pattern
  messages: MakerMessages['patterns'][Pattern]
}) {
  const [opening, setOpening] = useState(0)
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed')
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const item = workspace.selected
  const stored = makerValue(workspace, field)
  const value = menu.findIndex((option) => option.id === stored)
  const { title } = messages
  // Keep the label and display position of each source row. Only the ID
  // belongs to the card, and its order can differ from the displayed list.
  const choices = menu.map((option) => option.label)
  if (
    value < 0 ||
    choices.length !== field.choices?.length ||
    new Set(menu.map(({ id }) => id)).size !== menu.length ||
    menu.some(({ id, label }) => !Number.isInteger(id) || id < 0 || id >= menu.length || !label)
  )
    throw new Error('Missing Maker pattern labels')
  const open = phase === 'open'
  useLayoutEffect(() => {
    if (!open) return
    list.current!.querySelector<HTMLElement>('[aria-selected=true]')?.focus({ preventScroll: true })
    const close = () => setPhase('closed')
    window.addEventListener('blur', close)
    return () => window.removeEventListener('blur', close)
  }, [open])
  function dismiss() {
    setPhase('closing')
    trigger.current?.focus({ preventScroll: true })
  }
  function select(index: number) {
    if (open) dismiss()
    if (!workspace.preview && item === workspace.selected && index !== value)
      workspace.commitFields([{ field: field.id, value: menu[index]!.id }])
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement
    if (open && (event.key === 'Escape' || event.key === 'Tab')) {
      event.preventDefault()
      dismiss()
      return
    }
    const key = makerDirection(event)
    const next = key === 'ArrowRight' || (open && key === 'ArrowDown')
    const previous = key === 'ArrowLeft' || (open && key === 'ArrowUp')
    if (!previous && !next) return
    if (open && target.getAttribute('role') !== 'option') return
    event.preventDefault()
    const to = next ? target.nextElementSibling : target.previousElementSibling
    if (to instanceof HTMLButtonElement) to.focus({ preventScroll: true })
  }
  return (
    <div className={'kk-pattern kk-' + kind} role="group" aria-label={title} onKeyDown={navigate}>
      <div className="kk-pattern-heading">{title}</div>
      <div className="kk-pattern-row">
        <button
          type="button"
          className="kk-previous"
          aria-label={messages.previous}
          onClick={() => select((value + choices.length - 1) % choices.length)}
        />
        <button
          type="button"
          ref={trigger}
          className="kk-pattern-toggle"
          aria-label={title}
          aria-haspopup="listbox"
          aria-controls={open ? id : undefined}
          aria-expanded={open}
          onClick={() => {
            // A new native list starts at the top even during a prior fade.
            setOpening((n) => n + 1)
            setPhase('open')
          }}
        >
          <Caption text={choices[value]!} size={16} />
        </button>
        <button
          type="button"
          className="kk-next"
          aria-label={messages.next}
          onClick={() => select((value + 1) % choices.length)}
        />
      </div>
      {open && <div className="kk-pattern-blocker" onClick={dismiss} />}
      {phase !== 'closed' && (
        <div
          id={id}
          key={opening}
          role="listbox"
          ref={list}
          aria-label={title}
          aria-hidden={!open}
          className="kk-pattern-list"
          onAnimationEnd={(event) => {
            if (!open && event.target === event.currentTarget) setPhase('closed')
          }}
          style={{ height: Math.min(512, choices.length * 28) }}
        >
          <Choices selected={value} title={title} choices={choices} pick={select} />
        </div>
      )}
    </div>
  )
}
