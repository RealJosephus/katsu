import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react'
import { createRoot } from 'react-dom/client'
import type { MakerSkin } from '../../../assets/makerSkin'
import { makerDefaults, makerFields } from '../../../document/maker'
import type { Asset, Workspace } from '../../../document/workspace'
import type { SliderLimits } from '../../../formats/kk/sliderUnlocker'
import { englishMaker, type MakerMessages } from '../../i18n/maker'
import { categories, pages, type MakerCategory, type MakerPage } from './pages'
import { ShapeSlider } from './slider'
import { skinProperties } from './skin'
import styles from './maker.css?inline'

export interface MakerOptions {
  readonly skin: MakerSkin
  /** Initial characters supplied by the library, one per available profile. */
  readonly defaults: readonly Asset[]
  readonly messages?: MakerMessages
  readonly sliderUnlocker?: SliderLimits
  readonly page?: MakerPage
}

type Profiles = ReadonlyMap<number, ReturnType<typeof makerDefaults>>

function navigate(event: KeyboardEvent<HTMLElement>) {
  const node = event.target as HTMLElement
  const grid = node.closest('.kk-menu, .kk-categories, .kk-properties')
  if (!grid) return
  const horizontal = grid.classList.contains('kk-categories')
  const direction =
    event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp')
      ? -1
      : event.key === (horizontal ? 'ArrowRight' : 'ArrowDown')
        ? 1
        : 0
  if (!direction) return
  const controls = Array.from(
    grid.querySelectorAll<HTMLElement>(
      node.getAttribute('role') === 'slider' ? '[role="slider"]' : 'button',
    ),
  )
  const next = controls[controls.indexOf(node) + direction]
  if (next) {
    event.preventDefault()
    next.focus({ preventScroll: true })
  }
}

function Maker({
  workspace,
  options,
  profiles,
}: {
  workspace: Workspace
  options: MakerOptions
  profiles: Profiles
}) {
  useSyncExternalStore(workspace.subscribe, workspace.viewVersion)
  const { skin, messages = englishMaker, sliderUnlocker, page = 'ears' } = options
  const [category, choose] = useState<MakerCategory>(
    categories.face.some((id) => id === page) ? 'face' : 'body',
  )
  const [active, select] = useState<Record<MakerCategory, MakerPage>>({
    face: category === 'face' ? page : 'ears',
    body: category === 'body' ? page : 'upper',
  })
  const host = useRef<HTMLDivElement>(null)
  const textures = useMemo(() => skinProperties(skin), [skin])
  const item = workspace.selected
  const asset = item?.asset
  const profile =
    asset?.makerSex === undefined || !['KK 0.0.0', 'KK SP 0.0.0'].includes(asset.version)
      ? undefined
      : profiles.get(asset.makerSex)
  const fields = useMemo(() => profile && asset && makerFields(asset), [asset, profile])
  const current = active[category]
  useLayoutEffect(() => {
    const container = host.current!
    const canvas = container.firstElementChild as HTMLElement
    function layout() {
      canvas.style.transform = 'scale(' + container.getBoundingClientRect().width / 1920 + ')'
    }
    const observer = new ResizeObserver(layout)
    observer.observe(container)
    layout()
    return () => observer.disconnect()
  }, [])
  return (
    <>
      <style>{styles}</style>
      <div
        ref={host}
        className="kk-maker"
        lang={messages.language}
        style={textures}
        onKeyDown={navigate}
      >
        <div className="kk-canvas">
          {fields && item && profile && (
            <>
              <div className="kk-categories">
                {(['face', 'body'] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={'kk-' + id}
                    aria-label={messages.menu[id]}
                    aria-pressed={category === id}
                    onClick={() => choose(id)}
                  />
                ))}
              </div>
              <div className="kk-menu" role="group" aria-label={messages.menu[category]}>
                {categories[category].map((id) => (
                  <button
                    type="button"
                    key={id}
                    style={{ top: pages[id].slot * 40 }}
                    aria-pressed={id === current}
                    onClick={() => select({ ...active, [category]: id })}
                  >
                    {messages.menu[id]}
                  </button>
                ))}
              </div>
              <section
                className="kk-properties"
                aria-label={messages.menu[current]}
                key={item.id + '/' + item.asset.source.version + '/' + current}
              >
                {pages[current].fields.map((id) => (
                  <ShapeSlider
                    key={id}
                    workspace={workspace}
                    field={fields.get(id)!}
                    messages={messages}
                    label={messages.shape[id]}
                    limits={sliderUnlocker}
                    reset={profile.reset(id)}
                  />
                ))}
              </section>
            </>
          )}
        </div>
      </div>
    </>
  )
}

/** Mount the native shape menus over the editor viewport. The host owns the
 * workspace, history, file operations and selection for the entire session. */
export function mountMakerShapes(host: HTMLElement, workspace: Workspace, options: MakerOptions) {
  const profiles = new Map<number, ReturnType<typeof makerDefaults>>()
  for (const entry of options.defaults) {
    const profile = makerDefaults(entry)
    if (profiles.has(profile.sex)) throw new Error('Ambiguous Maker defaults')
    profiles.set(profile.sex, profile)
  }
  const asset = workspace.selected?.asset
  if (!asset || asset.makerSex === undefined || !profiles.has(asset.makerSex))
    throw new Error('Missing matching Maker defaults')
  makerFields(asset)
  const root = createRoot(host)
  root.render(<Maker workspace={workspace} options={options} profiles={profiles} />)
  return () => root.unmount()
}
