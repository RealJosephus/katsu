import type { MakerPatternCatalog } from '../../../assets/makerPatterns'
import {
  Fragment,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react'
import { createRoot } from 'react-dom/client'
import type { ExpandMaleMaker } from '../../../formats/kk/expandMaleMaker'
import { pupilKeys } from '../../../formats/kk/labels'
import { lookControls } from '../../../formats/kk/tracking'
import type { MakerLookFields } from '../../../document/makerTracking'
import { DisplayPanel, type MakerBackgrounds } from './display'
import { GeneralPanel, boundSkinLine, type SkinControls } from './general'
import { DetailPicker, type DetailWindows } from './detailPicker'
import { MakerScroll } from './scroll'
import { makerDirection } from './navigation'
import type { MakerSkin } from '../../../assets/makerSkin'
import {
  expressionFields,
  makerValue,
  makerDefaults,
  makerFields,
  supportsMakerVersion,
} from '../../../document/maker'
import type { Asset, Field, Workspace } from '../../../document/workspace'
import type { SliderLimits } from '../../../formats/kk/sliderUnlocker'
import type { MakerMessages } from '../../i18n/maker'
import {
  categories,
  pages,
  overviewGroups,
  overviewOrder,
  type MakerControl,
  type MakerCategory,
  type MakerPage,
} from './pages'
import { PatternDropdown } from './patterns'
import { ShapeSlider, ExpressionSlider } from './slider'
import { skinProperties } from './skin'
import styles from './maker.css?inline'

export interface MakerOptions {
  readonly skin: MakerSkin
  /** Field identities from the mounted face and body materials. */
  readonly skinLighting?: SkinControls
  readonly skinDetails?: DetailWindows
  readonly backgrounds?: MakerBackgrounds
  /** Expose controls only for the character with a live face binding. */
  readonly expressions?: {
    readonly asset: Asset
    readonly catalog?: MakerPatternCatalog
    /** Published by the mounted preview after binding the eye materials. */
    readonly eyeMenu?: MakerPatternCatalog['eyes']
    readonly foreground?: Readonly<Record<'eyes' | 'brows', Field>>
    readonly pupils?: readonly Field[]
    readonly shaking?: boolean | undefined
    readonly tracking?: MakerLookFields
    readonly sidebarScroll?: boolean
  }
  readonly highlight?: (field?: string) => void
  /** Initial characters supplied by the library, one per available profile. */
  readonly defaults: readonly Asset[]
  readonly messages: MakerMessages
  readonly sliderUnlocker?: SliderLimits
  /** Use initialMakerSelection on entry, or restore the owner's open panels. */
  readonly selection: {
    readonly category: MakerCategory
    readonly face: (typeof categories.face)[number]
    readonly body: (typeof categories.body)[number]
  }
  readonly expandMaleMaker?: ExpandMaleMaker
}

type Profiles = ReadonlyMap<number, ReturnType<typeof makerDefaults>>

function navigate(event: KeyboardEvent<HTMLElement>) {
  const node = event.target as HTMLElement
  if (node instanceof HTMLInputElement && node.type === 'radio') return
  const grid = node.closest('.kk-menu, .kk-categories, .kk-properties')
  if (!grid) return
  const horizontal = grid.classList.contains('kk-categories')
  const key = makerDirection(event)
  const direction =
    key === (horizontal ? 'ArrowLeft' : 'ArrowUp')
      ? -1
      : key === (horizontal ? 'ArrowRight' : 'ArrowDown')
        ? 1
        : 0
  if (!direction) return
  const controls = Array.from(
    grid.querySelectorAll<HTMLElement>(
      node.getAttribute('role') === 'slider'
        ? '[role="slider"]'
        : node.classList.contains('kk-reset')
          ? '.kk-reset'
          : 'button',
    ),
  )
  const next = controls[controls.indexOf(node) + direction]
  if (next) {
    event.preventDefault()
    next.focus({ preventScroll: true })
  }
}

function Foreground({
  workspace,
  field,
  title,
  choices,
}: {
  workspace: Workspace
  field: Field
  title: string
  choices: MakerMessages['foreground']['eyes']['choices']
}) {
  const name = useId()
  const item = workspace.selected
  const selected = makerValue(workspace, field)
  function navigateRadio(event: KeyboardEvent<HTMLInputElement>, index: number) {
    const key = makerDirection(event)
    const input = event.currentTarget
    if (key === 'Enter' || key === ' ') {
      event.preventDefault()
      if (key === 'Enter' && !event.repeat) input.click()
      return
    }
    if (!key.startsWith('Arrow')) return
    // Selectable.OnMove changes focus only. The browser's default radio
    // navigation would also write to the card and wrap around the group.
    event.preventDefault()
    const panel = input.closest('.kk-properties')!
    const eyes = panel.classList.contains('kk-eye-materials')
    let target: HTMLElement | undefined | null
    if (key === 'ArrowUp') {
      const selector = ['.kk-slider', '.kk-number', '.kk-reset'][index]!
      if (eyes || index !== 1)
        target = Array.from(panel.querySelectorAll<HTMLElement>(selector)).at(-1)
    } else if (key === 'ArrowLeft' && index === 0 && eyes) {
      target = panel.parentElement?.querySelector<HTMLButtonElement>(
        '.kk-menu [data-page="faceShapes"]',
      )
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const options = panel.querySelectorAll<HTMLInputElement>('input[type=radio]')
      target = options[index + (key === 'ArrowLeft' ? -1 : 1)]
    }
    target?.focus({ preventScroll: true })
  }
  return (
    <div className="kk-foreground" role="radiogroup" aria-label={title}>
      <span>{title}</span>
      {choices.map((label, value) => (
        <label key={value}>
          <input
            type="radio"
            name={name}
            value={value}
            checked={value === selected}
            onKeyDown={(event) => navigateRadio(event, value)}
            onChange={() => {
              if (!workspace.preview && workspace.selected === item && value !== selected)
                workspace.commitFields([{ field: field.id, value }])
            }}
          />
          {label}
        </label>
      ))}
    </div>
  )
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
  const { skin, messages, sliderUnlocker, selection } = options
  const [category, choose] = useState<MakerCategory>(selection.category)
  const [detailWindows, setDetailWindows] = useState({ face: false, body: false })
  const [active, select] = useState<Record<MakerCategory, MakerPage>>({
    face: selection.face,
    body: selection.body,
  })
  const host = useRef<HTMLDivElement>(null)
  const textures = useMemo(() => skinProperties(skin), [skin])
  const item = workspace.selected
  const asset = item?.asset
  const profile =
    asset?.makerSex === undefined || !supportsMakerVersion(asset.version)
      ? undefined
      : profiles.get(asset.makerSex)
  const fields = useMemo(() => profile && asset && makerFields(asset), [asset, profile])
  const expression = fields && options.expressions?.asset === asset && expressionFields(fields)
  const catalog = options.expressions?.catalog
  const binding = options.expressions?.foreground
  const foreground =
    expression &&
    expression.eyePattern &&
    options.expressions?.eyeMenu &&
    binding &&
    fields?.get('face.foregroundEyes') === binding.eyes &&
    fields.get('face.foregroundEyebrow') === binding.brows
      ? binding
      : undefined
  const current = active[category]
  const pupilFields = options.expressions?.pupils
  const pupils =
    expression &&
    expression.eyePattern &&
    options.expressions?.eyeMenu &&
    (asset?.eyesShaking === false ||
      (asset?.eyesShaking === true && options.expressions.shaking)) &&
    pupilFields?.length === pupilKeys.length &&
    pupilKeys.every((key, index) => profile?.has(key) && fields?.get(key) === pupilFields[index])
  const tracking = options.expressions?.tracking
  const look =
    pupils &&
    tracking &&
    (['eyes', 'neck'] as const).every(
      (part) =>
        fields?.get(lookControls[part].option) === tracking[part].option &&
        fields.get(lookControls[part].rate) === tracking[part].rate,
    )
      ? (['eyes', 'neck'] as const).map((part) => {
          const { option, rate, menu } = tracking[part]
          const id = makerValue(workspace, option)
          const kind = part === 'eyes' ? 'eyesLook' : 'neckLook'
          const label =
            part === 'eyes' ? messages.expression.eyesRate : messages.expression.neckRate
          return {
            option,
            rate,
            menu,
            kind,
            label,
            adjustable: menu.find((row) => row.id === id)!.adjustable,
          } as const
        })
      : []
  const memory = useMemo(() => new Map<string, number>(), [asset, item?.id])
  const male = profile?.sex === 0
  const overview = current === 'faceShapes' || current === 'bodyShapes' ? current : undefined
  const groups = overview ? overviewGroups(overview, male) : undefined
  const skinLine = boundSkinLine(fields, options.skinLighting)
  const details = options.skinDetails
  const detailPicker = skinLine &&
    details &&
    fields?.get('face.detailId') === details.fields.face &&
    fields.get('body.detailId') === details.fields.body && (
      <DetailPicker
        workspace={workspace}
        part={category}
        controls={details}
        labels={messages.skinDetails}
        open={detailWindows[category]}
        onOpen={(open) => setDetailWindows((previous) => ({ ...previous, [category]: open }))}
      />
    )
  const complete = (id: MakerPage) =>
    ((id !== 'faceAll' && id !== 'bodyAll') || !!skinLine) &&
    (id !== 'eyes' || !!foreground || !!pupils) &&
    pages[id].fields.every((field) => fields?.has(field) && profile?.has(field))
  function slider(id: MakerControl) {
    const caption = messages.shape(current, id)
    return (
      <ShapeSlider
        key={id}
        highlight={options.highlight}
        workspace={workspace}
        field={fields!.get(id)!}
        resetLabel={caption.reset}
        label={caption.label}
        limits={sliderUnlocker}
        reset={profile!.reset(id)}
      />
    )
  }
  function preset(action: keyof typeof messages.overview.faceShapes.presets) {
    if (!overview || !profile || workspace.preview || workspace.selected !== item) return
    const order = overviewOrder(overview, male && !options.expandMaleMaker?.height)
    workspace.commitFields(
      order.map((field) => ({
        field,
        value: action === 'defaults' ? profile.reset(field) : action === 'minimum' ? 0 : 1,
      })),
    )
  }
  useLayoutEffect(() => {
    const container = host.current!
    const canvas = container.firstElementChild as HTMLElement
    const backdrop = options.backgrounds?.layer
    function layout() {
      const scale = String(container.getBoundingClientRect().width / 1920)
      canvas.style.transform = 'scale(' + scale + ')'
      backdrop?.style.setProperty('--kk-maker-scale', scale)
    }
    const observer = new ResizeObserver(layout)
    observer.observe(container)
    layout()
    return () => {
      observer.disconnect()
      backdrop?.style.removeProperty('--kk-maker-scale')
    }
  }, [options.backgrounds])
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
                {categories[category].filter(complete).map((id) => (
                  <button
                    type="button"
                    key={id}
                    data-page={id}
                    style={{
                      top:
                        (pages[id].slot -
                          (id === 'bodyShapes' && male && !options.expandMaleMaker?.underhair
                            ? 1
                            : 0)) *
                        40,
                    }}
                    aria-pressed={id === current}
                    onClick={() => select({ ...active, [category]: id })}
                  >
                    <span
                      className={
                        id === 'faceShapes' || id === 'bodyShapes' ? 'kk-summary-name' : undefined
                      }
                    >
                      {messages.menu[id]}
                    </span>
                  </button>
                ))}
              </div>
              {complete(current) && (
                <section
                  className={
                    'kk-properties' +
                    (overview ? ' kk-overview' : current === 'eyes' ? ' kk-eye-materials' : '') +
                    (pupils && current === 'eyes' ? ' kk-pupils' : '')
                  }
                  aria-label={messages.menu[current]}
                  key={item.id + '/' + item.asset.source.version + '/' + current}
                >
                  {skinLine && (current === 'faceAll' || current === 'bodyAll') ? (
                    <GeneralPanel
                      page={current}
                      height={!male || !!options.expandMaleMaker?.height}
                      slider={slider}
                      workspace={workspace}
                      lines={skinLine}
                      detailPicker={detailPicker}
                      label={messages.skinLine}
                    />
                  ) : groups && overview ? (
                    <MakerScroll
                      memory={memory}
                      name={overview}
                      label={messages.menu[current]}
                      length={76 + (groups.length - 1) * 10 + groups.flat().length * 36}
                    >
                      <div className="kk-summary">{messages.overview[overview].summary}</div>
                      <div className="kk-presets">
                        {(['minimum', 'defaults', 'maximum'] as const).map((action) => (
                          <button type="button" key={action} onClick={() => preset(action)}>
                            {messages.overview[overview].presets[action]}
                          </button>
                        ))}
                      </div>
                      {groups.map((group, i) => (
                        <Fragment key={group[0]}>
                          {i > 0 && <div className="kk-divider" />}
                          {group.map(slider)}
                        </Fragment>
                      ))}
                    </MakerScroll>
                  ) : (
                    pages[current].fields.map(slider)
                  )}
                  {pupils && current === 'eyes' && (
                    <div>
                      {pupilKeys.slice(0, 2).map(slider)}
                      <div className="kk-divider" />
                      {pupilKeys.slice(2).map(slider)}
                    </div>
                  )}
                  {foreground && (current === 'eyes' || current === 'eyebrows') && (
                    <>
                      <div className="kk-divider" />
                      <Foreground
                        workspace={workspace}
                        field={current === 'eyes' ? foreground.eyes : foreground.brows}
                        {...messages.foreground[current === 'eyes' ? 'eyes' : 'brows']}
                      />
                      <div className="kk-divider" />
                    </>
                  )}
                </section>
              )}
              {(options.backgrounds || expression) && (
                <DisplayPanel
                  library={options.backgrounds}
                  messages={messages.display}
                  extraRows={look.filter((row) => row.adjustable).length}
                >
                  {expression && options.expressions && (
                    <div key={item.id + '/' + item.asset.source.version}>
                      {catalog &&
                        (['browPattern', 'eyePattern', 'mouthPattern'] as const).map((kind) => {
                          const field = expression[kind]
                          const menu =
                            kind === 'browPattern'
                              ? catalog.brows
                              : kind === 'eyePattern'
                                ? options.expressions?.eyeMenu
                                : catalog.mouth
                          if (!menu) return null
                          return (
                            field && (
                              <PatternDropdown
                                key={kind}
                                workspace={workspace}
                                field={field}
                                kind={kind}
                                menu={menu}
                                messages={messages.patterns[kind]}
                              />
                            )
                          )
                        })}
                      {(['eyes', 'mouth'] as const).map((key) => (
                        <div className={'kk-expression kk-' + key} key={key}>
                          <ExpressionSlider
                            workspace={workspace}
                            field={expression[key]}
                            label={messages.expression[key]}
                            wheel={!options.expressions?.sidebarScroll}
                          />
                        </div>
                      ))}
                      <label className="kk-no-blink">
                        <input
                          type="checkbox"
                          checked={!makerValue(workspace, expression.blink)}
                          onChange={(event) => {
                            if (!workspace.preview && item === workspace.selected)
                              workspace.commitFields([
                                {
                                  field: expression.blink.id,
                                  value: Number(!event.target.checked),
                                },
                              ])
                          }}
                        />
                        {messages.expression.noBlink}
                      </label>
                      {look.length > 0 && (
                        <div className="kk-look">
                          {look.map(({ option, rate, menu, kind, label, adjustable }) => (
                            <Fragment key={kind}>
                              <PatternDropdown
                                workspace={workspace}
                                field={option}
                                menu={menu}
                                kind={kind}
                                messages={messages.patterns[kind]}
                              />
                              {adjustable && (
                                <div className="kk-expression">
                                  <ExpressionSlider
                                    workspace={workspace}
                                    field={rate}
                                    label={label}
                                    wheel
                                  />
                                </div>
                              )}
                            </Fragment>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </DisplayPanel>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}

/** Mount an already selected pair of shape panels over the editor viewport. */
export function mountMakerShapes(host: HTMLElement, workspace: Workspace, options: MakerOptions) {
  const { selection, messages } = options
  if (
    !selection ||
    !messages ||
    !Object.hasOwn(categories, selection.category) ||
    !categories.face.includes(selection.face) ||
    !categories.body.includes(selection.body)
  )
    throw new Error('Missing Maker scene captions or shape selection')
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
