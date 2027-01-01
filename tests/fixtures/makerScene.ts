import { label, pointer } from '../assets/sceneFixture'
import { pupilLabels } from '../../src/formats/kk/labels'
import { categories, pages, type MakerControl } from '../../src/web/legacy/maker/pages'

// The English captions below belong to this generated test scene.
const names = {
  faceAll: 'General face',
  bodyAll: 'General body',
  faceShapes: 'All shapes',
  bodyShapes: 'All shapes',
  ears: 'Ears',
  chin: 'Chin',
  cheeks: 'Cheeks',
  eyebrows: 'Eyebrows',
  eyeShape: 'Eye shape',
  eyes: 'Eyes',
  upper: 'Upper body',
  lower: 'Lower body',
  arms: 'Arms',
  legs: 'Legs',
}
const controls: Record<MakerControl, string> = {
  ...pupilLabels,
  'face.cheekGlossPower': 'Cheek gloss',
  'face.detailPower': 'Face detail',
  'body.detailPower': 'Body detail',
  'body.skinGlossPower': 'Skin gloss',
  'body.bustSoftness': 'Bust softness',
  'body.bustWeight': 'Bust weight',
  'body.areolaSize': 'Areola size',
  b0: 'Height',
  b1: 'Head size',
  b4: 'Bust size',
  b5: 'Bust height',
  b6: 'Bust pitch',
  b7: 'Bust separation',
  b8: 'Bust angle',
  b9: 'Bust sharpness',
  b10: 'Bust shape',
  b11: 'Areola projection',
  b12: 'Nipple thickness',
  b13: 'Nipple height',
  f0: 'Face width',
  f1: 'Upper face depth',
  f2: 'Upper face height',
  f3: 'Upper face size',
  f4: 'Lower face depth',
  f5: 'Lower face width',
  f14: 'Cheekbone width',
  f15: 'Cheekbone depth',
  f16: 'Cheek width',
  f17: 'Cheek depth',
  f18: 'Cheek height',
  f19: 'Eyebrow height',
  f20: 'Eyebrow spacing',
  f21: 'Eyebrow angle',
  f22: 'Inner eyebrow shape',
  f23: 'Outer eyebrow shape',
  f24: 'Upper eyelid 1',
  f25: 'Upper eyelid 2',
  f26: 'Upper eyelid 3',
  f27: 'Lower eyelid 1',
  f28: 'Lower eyelid 2',
  f29: 'Lower eyelid 3',
  f30: 'Eye height',
  f31: 'Eye spacing',
  f32: 'Eye depth',
  f33: 'Eye tilt',
  f34: 'Eye vertical size',
  f35: 'Eye horizontal size',
  f36: 'Inner corner position',
  f37: 'Outer corner height',
  f38: 'Nose tip height',
  f39: 'Nose position',
  f40: 'Nose bridge height',
  f41: 'Mouth height',
  f42: 'Mouth width',
  f43: 'Mouth depth',
  f44: 'Upper lip shape',
  f45: 'Lower lip shape',
  f46: 'Mouth corner shape',
  f47: 'Ear size',
  f48: 'Ear angle (Y axis)',
  f49: 'Ear angle (Z axis)',
  f50: 'Upper ear shape',
  f51: 'Lower ear shape',
  f6: 'Lower jaw height',
  f7: 'Lower jaw depth',
  f8: 'Chin height',
  f9: 'Chin width',
  f10: 'Chin depth',
  f11: 'Chin tip height',
  f12: 'Chin tip depth',
  f13: 'Chin tip width',
  b2: 'Neck width',
  b3: 'Neck depth',
  b14: 'Shoulder torso width',
  b15: 'Shoulder torso depth',
  b16: 'Upper torso width',
  b17: 'Upper torso depth',
  b18: 'Lower torso width',
  b19: 'Lower torso depth',
  b20: 'Waist height',
  b21: 'Abdomen',
  b22: 'Upper waist width',
  b23: 'Upper waist depth',
  b24: 'Lower waist width',
  b25: 'Lower waist depth',
  b26: 'Hip size',
  b27: 'Hip angle',
  b28: 'Upper thigh width',
  b29: 'Upper thigh depth',
  b30: 'Lower thigh width',
  b31: 'Lower thigh depth',
  b32: 'Below-knee width',
  b33: 'Below-knee depth',
  b34: 'Calf size',
  b35: 'Ankle width',
  b36: 'Ankle depth',
  b37: 'Shoulder width',
  b38: 'Shoulder depth',
  b39: 'Upper arm width',
  b40: 'Upper arm depth',
  b41: 'Elbow width',
  b42: 'Elbow depth',
  b43: 'Forearm size',
}

class Node {
  readonly children: Node[] = []
  readonly name: string
  text?: string
  constructor(name: string) {
    this.name = name
  }
  add(name: string) {
    const node = new Node(name)
    this.children.push(node)
    return node
  }
  path(names: string) {
    return names
      .split('/')
      .reduce<Node>(
        (parent, name) => parent.children.find((entry) => entry.name === name) ?? parent.add(name),
        this,
      )
  }
}

function scene() {
  const root = new Node('CustomScene')
  const front = root.path('CustomRoot/FrontUIGroup')
  const tree = front.path('CustomUIGroup/CvsMenuTree')
  for (const category of ['face', 'body'] as const) {
    const parent = tree.add(category === 'face' ? '00_FaceTop' : '01_BodyTop')
    const groups =
      category === 'face'
        ? ['All', 'Ear', 'Chin', 'Cheek', 'Eyebrow', 'Eye01', 'Eye02', 'Shape']
        : ['All', 'Upper', 'Lower', 'Arm', 'Leg', 'Shape']
    for (const [index, page] of categories[category].entries()) {
      const group = groups[index]!
      const button = parent.add('tgl' + group)
      button.path('imgOff/textSubMenu').text = names[page]
      const panel = button.add(group + 'Top')
      if (page === 'bodyAll') panel.path('tglSkinLine/imgTglCol/textTgl').text = 'Show skin lines'
      if (page === 'faceAll') panel.path('tglDetailKind/textKindTitle').text = 'Face detail type'
      if (page === 'bodyAll') panel.path('tglSkinKind/textKindTitle').text = 'Body detail type'
      const rows = group === 'Shape' ? panel.path('Scroll View/Viewport/Content') : panel
      if (group === 'Shape') {
        rows.path('txtExplanation/textMsg').text = 'All shape adjustments are collected here.'
        const suffix = category === 'face' ? ['Min', 'Default', 'Max'] : ['S', 'M', 'L']
        for (const [i, name] of ['Minimum', 'Default', 'Maximum'].entries())
          rows.path('grpBtn/btn' + suffix[i] + '/textBtn').text = name
      }
      const fields =
        page === 'eyes'
          ? [...Object.keys(pupilLabels), 'tone', 'position', 'size']
          : pages[page].fields
      for (const field of fields) {
        const row = rows.add(
          group === 'Shape' && field.startsWith('body.') ? 'sldTempZ' : 'sldTemp',
        )
        const material = group === 'All' && field.includes('.')
        row.add(page === 'eyes' || material ? 'textSld' : 'textShape').text =
          field === 'f11' && page === 'faceShapes'
            ? 'Overview chin tip'
            : field === 'f0' && page === 'faceAll'
              ? 'Whole face width'
              : (controls[field as MakerControl] ?? field)
        row.path('Button/textDef').text = material
          ? 'Restore ' + controls[field as MakerControl]
          : 'Reset'
      }
      if (page === 'eyebrows' || page === 'eyes') {
        const radio = panel.add(page === 'eyes' ? 'rbEyeForground' : 'rbEyebrowForground')
        radio.add('textTglTitle').text =
          page === 'eyes' ? 'Eyes in front of hair' : 'Brows in front of hair'
        for (const [i, name] of ['Use configuration', 'Off', 'On'].entries())
          radio.path('imgRbCol0' + i + '/textRbSelect').text = name
      }
    }
  }
  const draw = front.add('CvsDraw')
  draw.path('tglPopup/textMenuTop').text = 'Preview controls'
  const top = draw.add('Top')
  for (const [name, text] of Object.entries({
    txtEyebrowPtn: 'Eyebrow pattern',
    txtEyesPtn: 'Eye pattern',
    txtMouthPtn: 'Mouth pattern',
    txtEyesLook: 'Gaze',
    txtNeckLook: 'Head direction',
    txtEyeOpen: 'Eye openness',
    txtMouthOpen: 'Mouth openness',
    grpEyesLookRate: 'Gaze amount',
    grpNeckLookRate: 'Head turn amount',
    txtBack: 'Background type',
    'grpBackNo/btnSelect': 'No files',
  }))
    top.path(name + '/text').text = text
  top.path('tglBlink/imgTglCol/textTgl').text = 'No blinking'
  return root
}

function word(n: number) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}

/** A type-tree-free player file. The object table runs backwards so row
 * order must come from the transforms, never from PathIDs or file offsets. */
export function makerSceneFile(settings: readonly Buffer[] = []) {
  const script = pointer(9876543210n)
  script.writeUInt32LE(1)
  const records: { id: bigint; type: number; data: Buffer }[] = []
  let index = 9007199254740993n
  function visit(node: Node, parent: bigint, depth: number) {
    const id = index++,
      transform = index++,
      parts = [pointer(transform)]
    if (node.text !== undefined) {
      const component = index++
      parts.push(pointer(component))
      const data = Buffer.concat([
        pointer(id),
        word(1),
        script,
        Buffer.alloc(36),
        word(0),
        word(123),
        Buffer.alloc(124),
        label(node.text),
        Buffer.alloc(556),
      ])
      records.push({ id: component, type: 3, data })
    }
    const children = node.children.map((entry): Buffer =>
      pointer(visit(entry, transform, depth + 1)),
    )
    records.push({
      id,
      type: 0,
      data: Buffer.concat([
        word(parts.length),
        ...parts,
        word(5),
        label(node.name),
        Buffer.alloc(3),
      ]),
    })
    records.push({
      id: transform,
      type: depth < 3 ? 1 : 2,
      data: Buffer.concat([
        pointer(id),
        Buffer.alloc(40),
        word(children.length),
        ...children,
        pointer(parent),
        Buffer.alloc(depth < 3 ? 0 : 40),
      ]),
    })
    return transform
  }
  visit(scene(), 0n, 0)
  for (const data of settings) records.push({ id: index++, type: 4, data })
  const types = [1, 4, 224, 114, 104].map((id) => {
    const data = Buffer.alloc(id === 114 ? 39 : 23)
    data.writeUInt32LE(id)
    data.writeInt16LE(id === 114 ? 0 : -1, 5)
    if (id === 114)
      data.write('cc1e0703e27a1b1ca1bb1901b066d6aecdb4459900f4743ae0e8ca5a2c3a821a', 7, 'hex')
    if (id === 104) data.write('00ad972a9b8de1baeacb62e297cbb968', 7, 'hex')
    return data
  })
  const head = Buffer.concat([
    Buffer.alloc(20),
    Buffer.from('5.6.2f1\0'),
    word(19),
    Buffer.alloc(1),
    word(types.length),
    ...types,
    word(records.length),
  ])
  const tail = Buffer.concat([
    word(1),
    script,
    word(1),
    Buffer.alloc(21),
    Buffer.from('globalgamemanagers.assets\0\0'),
  ])
  const table = Buffer.alloc(records.length * 20)
  let length = 0
  for (const [i, { id, type, data }] of records.reverse().entries()) {
    const at = i * 20
    table.writeBigInt64LE(id, at)
    table.writeUInt32LE(length, at + 8)
    table.writeUInt32LE(data.length, at + 12)
    table.writeUInt32LE(type, at + 16)
    length += data.length
  }
  const metadata = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4), table, tail])
  const base = Math.ceil(metadata.length / 16) * 16
  metadata.writeUInt32BE(metadata.length - 20)
  metadata.writeUInt32BE(base + length, 4)
  metadata.writeUInt32BE(17, 8)
  metadata.writeUInt32BE(base, 12)
  return Buffer.concat([
    metadata,
    Buffer.alloc(base - metadata.length),
    ...records.map(({ data }) => data),
  ])
}
