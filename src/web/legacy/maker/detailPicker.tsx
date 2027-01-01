import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { MakerTexture } from '../../../assets/makerTextures'
import { makerValue } from '../../../document/maker'
import type { Workspace } from '../../../document/workspace'
import type { SkinPart } from '../../../formats/kk/skinDetails'
import type { MakerMessages } from '../../i18n/maker'
import { makerDirection } from './navigation'
import type { SkinDetailControls } from './skinDetails'

export interface DetailWindows extends SkinDetailControls {
  readonly titles: Readonly<Record<SkinPart, string>>
}

function Thumbnail({ image }: { image: MakerTexture }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const context = ref.current!.getContext('2d')
    if (!context) throw new Error('Unable to paint Maker detail thumbnail')
    const { pixels, width, height } = image
    const base = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, width * height * 4)
    context.putImageData(new ImageData(base, width, height), 0, 0)
  }, [image])
  return <canvas aria-hidden="true" ref={ref} width={image.width} height={image.height} />
}

export function DetailPicker({
  workspace,
  part,
  controls,
  labels,
  open,
  onOpen,
}: {
  workspace: Workspace
  part: SkinPart
  controls: DetailWindows
  labels: MakerMessages['skinDetails']
  open: boolean
  onOpen: (open: boolean) => void
}) {
  const item = workspace.selected
  const field = controls.fields[part]
  const choices = controls.options[part]
  const title = controls.titles[part]
  const current = makerValue(workspace, field)
  const selected = choices.get(current)!
  const id = useId()
  const [hover, setHover] = useState<number>()
  // A Toggle submit can move the checkmark without invoking the player's
  // pointer callback. Prev and Next start at the checked cell.
  const [marked, mark] = useState(current)
  useLayoutEffect(() => {
    mark(current)
    setHover(undefined)
  }, [current])
  function choose(value: number) {
    if (workspace.selected !== item || workspace.preview) return
    mark(value)
    setHover(undefined)
    if (value !== current) workspace.commitFields([{ field: field.id, value }])
  }
  function step(delta: number) {
    const ids = [...choices.keys()]
    choose(ids[(ids.indexOf(marked) + delta + ids.length) % ids.length]!)
  }
  function show(next: boolean) {
    setHover(undefined)
    onOpen(next)
  }
  function navigate(event: KeyboardEvent<HTMLElement>) {
    const direction = makerDirection(event)
    if (direction === ' ' || (direction === 'Enter' && event.repeat)) {
      event.preventDefault()
      return
    }
    if (!direction.startsWith('Arrow')) return
    event.preventDefault()
    event.stopPropagation()
    const node = event.target as HTMLButtonElement
    const panel = node.closest('.kk-properties')!
    const focus = (selector: string) =>
      panel.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
    if (node.classList.contains('kk-kind')) {
      const inputs = panel.querySelectorAll<HTMLInputElement>('.kk-number')
      if (direction === 'ArrowUp')
        inputs[part === 'face' ? 4 : inputs.length - 3]?.focus({ preventScroll: true })
      if (direction === 'ArrowDown' && part === 'face') focus('.kk-detail .kk-number')
      if (direction === 'ArrowLeft' && part === 'body')
        panel
          .closest('.kk-canvas')
          ?.querySelector<HTMLElement>('[data-page="arms"]')
          ?.focus({ preventScroll: true })
    } else if (node.classList.contains('kk-close') && direction === 'ArrowDown') focus('.kk-next')
    else if (node.classList.contains('kk-next') && direction === 'ArrowUp') focus('.kk-close')
    else if (node.classList.contains('kk-previous') && direction === 'ArrowLeft') focus('.kk-reset')
    else if (node === panel.querySelector('[role=option]') && direction === 'ArrowUp')
      focus('.kk-previous')
  }
  return (
    <>
      <div className="kk-kind-row" onKeyDown={navigate}>
        <span>{labels[part]}</span>
        <button
          type="button"
          className="kk-kind"
          aria-label={labels[part]}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => show(!open)}
        >
          <span>{selected.label}</span>
          <Thumbnail image={selected.thumbnail} />
        </button>
      </div>
      {open && (
        <div
          className="kk-detail-window"
          id={id}
          role="dialog"
          aria-label={title}
          onKeyDown={navigate}
        >
          <div className="kk-detail-title">
            <span>{title}</span>
            <button
              type="button"
              className="kk-close"
              aria-label={labels.close}
              onClick={() => show(false)}
            />
          </div>
          <div className="kk-detail-selection">
            <button
              type="button"
              className="kk-previous"
              aria-label={labels.previous}
              onClick={() => step(-1)}
            />
            <output>{hover === undefined ? selected.label : choices.get(hover)!.label}</output>
            <button
              type="button"
              className="kk-next"
              aria-label={labels.next}
              onClick={() => step(1)}
            />
          </div>
          <div className="kk-detail-grid" role="listbox" aria-label={labels[part]}>
            {[...choices.values()].map(({ id, label, thumbnail }) => (
              <button
                key={id}
                type="button"
                role="option"
                aria-label={label}
                aria-selected={marked === id}
                onPointerEnter={() => setHover(id)}
                onPointerLeave={() => setHover(undefined)}
                onClick={(event) => (event.detail === 0 ? mark(id) : choose(id))}
              >
                <Thumbnail image={thumbnail} />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
