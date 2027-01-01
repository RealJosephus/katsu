import type { KeyboardEvent, ReactNode } from 'react'
import { makerValue } from '../../../document/maker'
import type { bindSkinLighting } from '../../../document/makerSkinLighting'
import type { Field, Workspace } from '../../../document/workspace'
import { makerDirection } from './navigation'
import { generalShapes, type MakerControl } from './pages'

export type SkinControls = ReturnType<typeof bindSkinLighting>['fields']

export function boundSkinLine(
  fields: ReadonlyMap<string, Field> | undefined,
  controls: SkinControls | undefined,
) {
  if (
    fields &&
    controls &&
    fields.get('face.detailPower') === controls.faceDetail &&
    fields.get('face.cheekGlossPower') === controls.cheekGloss &&
    fields.get('body.detailPower') === controls.bodyDetail &&
    fields.get('body.skinGlossPower') === controls.bodyGloss &&
    fields.get('body.drawAddLine') === controls.lines
  )
    return controls.lines
}

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  const key = makerDirection(event)
  const node = event.target as HTMLElement
  if (node.classList.contains('kk-reset') && key === 'ArrowLeft') {
    event.preventDefault()
    node.parentElement
      ?.querySelector<HTMLInputElement>('.kk-number')
      ?.focus({ preventScroll: true })
  }
  // The head size and body detail groups navigate into the bone type
  // controls. Never skip over them to an unrelated slider or reset button.
  const group = node.closest('.kk-body-shape, .kk-body-material')
  if (!group || (key !== 'ArrowUp' && key !== 'ArrowDown')) return
  const column = group.querySelectorAll(
    node.classList.contains('kk-reset') ? '.kk-reset' : '.kk-slider',
  )
  if (node === column[key === 'ArrowUp' ? 0 : column.length - 1]) {
    event.preventDefault()
    event.stopPropagation()
  }
}

export function GeneralPanel({
  page,
  height,
  slider,
  workspace,
  lines,
  label,
  detailPicker,
}: {
  page: keyof typeof generalShapes
  height: boolean
  slider: (id: MakerControl) => ReactNode
  workspace: Workspace
  lines: Field
  label: string
  detailPicker: ReactNode
}) {
  const item = workspace.selected
  if (page === 'faceAll')
    return (
      <div className="kk-face-all" onKeyDown={navigate}>
        <div className="kk-divider" />
        {generalShapes.faceAll.map(slider)}
        <div className="kk-divider" />
        <div className="kk-detail">
          {detailPicker}
          {slider('face.detailPower')}
        </div>
      </div>
    )
  return (
    <div className="kk-body-all" onKeyDown={navigate}>
      <div className="kk-body-shape">
        {generalShapes.bodyAll.map((id) => (id !== 'b0' || height) && slider(id))}
      </div>
      <div className="kk-divider" />
      <div className="kk-divider" />
      <div className="kk-body-material">
        <div className="kk-detail">
          {detailPicker}
          {slider('body.detailPower')}
        </div>
        <div className="kk-divider" />
        <div className="kk-gloss">{slider('body.skinGlossPower')}</div>
      </div>
      <div className="kk-skin-line">
        <label>
          <input
            type="checkbox"
            checked={makerValue(workspace, lines) === 1}
            onChange={(event) => {
              if (!workspace.preview && workspace.selected === item)
                workspace.commitFields([{ field: lines.id, value: Number(event.target.checked) }])
            }}
            onKeyDown={(event) => {
              const key = makerDirection(event)
              if (!key.startsWith('Arrow') && key !== 'Enter' && key !== ' ') return
              event.preventDefault()
              event.stopPropagation()
              if (key === 'Enter' && !event.repeat) event.currentTarget.click()
              if (key === 'ArrowUp' || key === 'ArrowRight') {
                const selector = key === 'ArrowUp' ? '.kk-detail' : '.kk-gloss'
                event.currentTarget
                  .closest('.kk-body-all')
                  ?.querySelector<HTMLElement>(selector + ' .kk-slider')
                  ?.focus({ preventScroll: true })
              }
            }}
          />
          {label}
        </label>
      </div>
    </div>
  )
}
