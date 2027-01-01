import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import type { MakerMessages } from '../../i18n/maker'
import { makerDirection } from './navigation'

export interface MakerBackgrounds {
  /** A dedicated layer behind the 3D viewport in the same 16:9 stage. */
  readonly layer: HTMLElement
  /** Files at the root of the selected background folder, in enumeration order. */
  readonly files: readonly File[]
  readonly onError: (file: File, error: unknown) => void
}

function count(value: number) {
  return String(value).padStart(3, '0')
}

/** Keep the visible image until a newer request actually decodes. A late
 * completion must not overwrite a later choice or touch an unmounted layer. */
function useBackdrop({ layer, onError }: MakerBackgrounds, file: File | undefined) {
  const current = useRef<HTMLImageElement | null>(null)
  useLayoutEffect(
    () => () => {
      current.current?.remove()
      current.current = null
    },
    [layer],
  )
  useLayoutEffect(() => {
    if (!file) {
      current.current?.remove()
      current.current = null
      return
    }
    const image = new Image()
    image.alt = ''
    image.draggable = false
    image.className = 'kk-backdrop'
    let disposed = false
    const url = URL.createObjectURL(file.slice(0, file.size, 'image/png'))
    const show = async () => {
      try {
        const header = new Uint8Array(await file.slice(0, 8).arrayBuffer())
        if (disposed) return
        if (![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => header[i] === v))
          throw new Error('Invalid background PNG')
        image.src = url
        await image.decode()
        if (disposed) return
        current.current?.remove()
        layer.append(image)
        current.current = image
      } catch (error) {
        if (!disposed) onError(file, error)
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    void show()
    return () => {
      disposed = true
      if (current.current !== image) image.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [file, layer, onError])
}

function Backgrounds({
  library,
  messages,
}: {
  library: MakerBackgrounds
  messages: MakerMessages['display']
}) {
  const [position, setPosition] = useState(0)
  const files = useMemo(() => library.files.filter((f) => /\.png$/i.test(f.name)), [library.files])
  const total = files.length
  const index = position < total ? position : 0
  useBackdrop(library, files[index])
  function move(step: number) {
    // The native next action divides by zero on an empty folder.
    if (total) setPosition((value) => ((value < total ? value : 0) + step + total) % total)
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const key = makerDirection(event)
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return
    const target = event.currentTarget.querySelector<HTMLButtonElement>(
      key === 'ArrowLeft' ? '.kk-previous' : '.kk-next',
    )
    if (target && !target.disabled) {
      event.preventDefault()
      target.focus({ preventScroll: true })
    }
  }
  return (
    <>
      <div className="kk-display-heading">{messages.background}</div>
      <div
        className="kk-background-images"
        role="group"
        aria-label={messages.background}
        onKeyDown={navigate}
      >
        <button
          type="button"
          className="kk-previous"
          aria-label={messages.previous}
          disabled={!total}
          onClick={() => move(-1)}
        />
        <output>{total ? count(index + 1) + ' / ' + count(total) : messages.empty}</output>
        <button
          type="button"
          className="kk-next"
          aria-label={messages.next}
          disabled={!total}
          onClick={() => move(1)}
        />
      </div>
    </>
  )
}

export function DisplayPanel({
  library,
  messages,
  extraRows,
  children,
}: {
  library: MakerBackgrounds | undefined
  messages: MakerMessages['display']
  extraRows: number
  children?: ReactNode
}) {
  const [expanded, expand] = useState(true)
  return (
    <aside className="kk-display" aria-label={messages.title}>
      <button
        className="kk-display-toggle"
        type="button"
        aria-expanded={expanded}
        onClick={() => expand(!expanded)}
      >
        <span>{messages.title}</span>
      </button>
      <div hidden={!expanded} className="kk-display-body">
        {expanded && children}
        {library && (
          <div style={{ position: 'relative', top: 44 * extraRows }}>
            <Backgrounds library={library} messages={messages} />
          </div>
        )}
      </div>
    </aside>
  )
}
