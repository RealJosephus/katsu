import type { MakerCaption } from '../../assets/makerCaptions'
import { pupilKeys } from '../../formats/kk/labels'
import {
  categories,
  generalShapes,
  pages,
  type MakerControl,
  type MakerPage,
} from '../legacy/maker/pages'

const panels = {
  faceAll: 'All',
  bodyAll: 'All',
  ears: 'Ear',
  chin: 'Chin',
  cheeks: 'Cheek',
  eyebrows: 'Eyebrow',
  eyeShape: 'Eye01',
  eyes: 'Eye02',
  faceShapes: 'Shape',
  upper: 'Upper',
  lower: 'Lower',
  arms: 'Arm',
  legs: 'Leg',
  bodyShapes: 'Shape',
} as const satisfies Record<MakerPage, string>

export type MakerMessages = ReturnType<typeof makerMessages>

/** Bind the player's captions to controls, not just fields. For example,
 * the chin page and the overview use different wording for the same value. */
export function makerMessages(captions: readonly MakerCaption[]) {
  const values = new Map<string, string[]>()
  for (const { path, text } of captions) {
    // The three independent body controls share the overview's sibling order.
    const key = path.replace('/sldTempZ/', '/sldTemp/')
    const rows = values.get(key)
    if (rows) rows.push(text)
    else values.set(key, [text])
  }
  function labels(path: string, count: number, allowEmpty = false) {
    const rows = values.get(path)
    if (rows?.length !== count || (!allowEmpty && rows.some((row) => !row)))
      throw new Error('Missing or ambiguous Maker caption: ' + path)
    return rows
  }
  function one(path: string) {
    return labels(path, 1)[0]!
  }
  const menu = {} as Record<MakerPage, string>
  const shapes = new Map<MakerPage, Map<MakerControl, { label: string; reset: string }>>()
  const face = '00_FaceTop/'
  const body = '01_BodyTop/'
  const content = 'Scroll View/Viewport/Content/'
  for (const category of ['face', 'body'] as const) {
    for (const page of categories[category]) {
      const name = panels[page]
      const entry = (category === 'face' ? face : body) + 'tgl' + name + '/'
      menu[page] = one(entry + 'imgOff/textSubMenu')
      const root = entry + name + 'Top/' + (name === 'Shape' ? content : '') + 'sldTemp/'
      // Eye02 has three more gradient sliders after the first six.
      const fields = page === 'eyes' ? pupilKeys : pages[page].fields
      const count = page === 'eyes' ? 9 : fields.length
      // The opening panels use different caption components for the shape
      // group and the following material sliders. Reset buttons span both.
      const shapeCount = page === 'faceAll' || page === 'bodyAll' ? generalShapes[page].length : 0
      const names = shapeCount
        ? [
            ...labels(root + 'textShape', shapeCount),
            ...labels(root + 'textSld', count - shapeCount),
          ]
        : labels(root + (page === 'eyes' ? 'textSld' : 'textShape'), count)
      const resets = labels(root + 'Button/textDef', count)
      shapes.set(
        page,
        new Map(fields.map((id, i) => [id, { label: names[i]!, reset: resets[i]! }])),
      )
    }
  }
  function overview(parent: string, minimum: string, defaults: string, maximum: string) {
    const root = parent + 'tglShape/ShapeTop/' + content
    const button = (id: string) => one(root + 'grpBtn/btn' + id + '/textBtn')
    return {
      summary: one(root + 'txtExplanation/textMsg'),
      presets: { minimum: button(minimum), defaults: button(defaults), maximum: button(maximum) },
    }
  }
  function foreground(path: string) {
    const choice = (i: number) => one(face + path + '/imgRbCol0' + i + '/textRbSelect')
    return {
      title: one(face + path + '/textTglTitle'),
      choices: [choice(0), choice(1), choice(2)] as const,
    }
  }
  const draw = (id: string) => one('CvsDraw/Top/' + id + '/text')
  function pattern(id: string, accessibleName: string) {
    return {
      title: draw(id),
      previous: 'Previous ' + accessibleName,
      next: 'Next ' + accessibleName,
    }
  }
  return {
    language: 'ja',
    // Icon-only buttons have no visible caption in the scene.
    menu: { face: 'Face', body: 'Body', ...menu },
    skinLine: one(body + 'tglAll/AllTop/tglSkinLine/imgTglCol/textTgl'),
    skinDetails: {
      face: one(face + 'tglAll/AllTop/tglDetailKind/textKindTitle'),
      body: one(body + 'tglAll/AllTop/tglSkinKind/textKindTitle'),
      previous: 'Previous detail',
      next: 'Next detail',
      close: 'Close',
    },
    shape(page: MakerPage, field: MakerControl) {
      const result = shapes.get(page)?.get(field)
      if (!result) throw new Error('Unbound Maker caption: ' + page + '/' + field)
      return result
    },
    overview: {
      faceShapes: overview(face, 'Min', 'Default', 'Max'),
      bodyShapes: overview(body, 'S', 'M', 'L'),
    },
    foreground: {
      eyes: foreground('tglEye02/Eye02Top/rbEyeForground'),
      brows: foreground('tglEyebrow/EyebrowTop/rbEyebrowForground'),
    },
    patterns: {
      browPattern: pattern('txtEyebrowPtn', 'eyebrow pattern'),
      eyePattern: pattern('txtEyesPtn', 'eye pattern'),
      mouthPattern: pattern('txtMouthPtn', 'mouth pattern'),
      eyesLook: pattern('txtEyesLook', 'gaze'),
      neckLook: pattern('txtNeckLook', 'head direction'),
    },
    expression: {
      eyes: draw('txtEyeOpen'),
      mouth: draw('txtMouthOpen'),
      noBlink: one('CvsDraw/Top/tglBlink/imgTglCol/textTgl'),
      eyesRate: draw('grpEyesLookRate'),
      neckRate: draw('grpNeckLookRate'),
    },
    display: {
      title: one('CvsDraw/tglPopup/textMenuTop'),
      background: draw('txtBack'),
      previous: 'Previous background',
      next: 'Next background',
      empty: labels('CvsDraw/Top/grpBackNo/btnSelect/text', 1, true)[0]!,
    },
  }
}
