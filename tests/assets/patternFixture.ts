import { encode } from '@msgpack/msgpack'
import { words } from './archive'
import { treeBuilder } from './linkedBundle'
import { assembleScene, label, pointer, sceneRecords } from './sceneFixture'

type Fault =
  | 'script'
  | 'owner'
  | 'duplicate'
  | 'missing'
  | 'invalid'
  | 'number'
  | 'distribution'
  | 'row'
  | 'column'
  | 'texture'
  | 'link'
  | 'slot'
  | 'tiles'
  | 'morph'
  | 'trailing'
  | 'trackingHeader'
  | 'trackingID'
  | 'trackingPattern'
  | 'trackingTarget'
  | 'trackingRate'
  | 'trackingRow'
  | 'trackingLabel'
  | 'trackingMissing'
  | 'detailMissing'
  | 'detailDuplicate'
  | 'detailFilter'
  | 'detailName'
  | 'detailID'

function menuType() {
  const { field, string, build } = treeBuilder()
  function link(type: string, name: string) {
    field(1, 'PPtr<' + type + '>', name, 12)
    field(2, 'int', 'm_FileID', 4)
    field(2, 'SInt64', 'm_PathID', 8)
  }
  field(0, 'MonoBehaviour', 'Base')
  link('GameObject', 'm_GameObject')
  field(1, 'UInt8', 'm_Enabled', 1, true)
  link('MonoScript', 'm_Script')
  string(1, 'm_Name')
  field(1, 'Param', 'list')
  field(2, 'Array', 'Array')
  field(3, 'int', 'size', 4)
  field(3, 'Param', 'data')
  field(4, 'vector', 'list')
  field(5, 'Array', 'Array')
  field(6, 'int', 'size', 4)
  string(6, 'data')
  return Buffer.concat([words(114), Buffer.of(0, 255, 255), Buffer.alloc(32), build()])
}

export function patternMenus(fault?: Fault) {
  const { prefix } = sceneRecords()
  const { field, string, build } = treeBuilder()
  field(0, 'MonoScript', 'Base')
  for (const field of ['m_ClassName', 'm_Namespace', 'm_AssemblyName']) string(1, field)
  const script = Buffer.concat([words(115), Buffer.of(0, 255, 255), Buffer.alloc(16), build()])
  const objects = [
    {
      id: 1n,
      index: 0,
      data: Buffer.concat([
        label(fault === 'script' ? 'Unknown' : 'ExcelData'),
        label(''),
        label('Assembly-CSharp.dll'),
      ]),
    },
  ]
  function addTable(name: string, id: number, rows: Buffer[]) {
    const data = Buffer.concat([
      pointer(fault === 'owner' ? 1n : 0n),
      words(1),
      pointer(fault === 'link' ? 3n : 1n),
      label(name),
      words(rows.length),
      ...rows,
    ])
    objects.push({ id: BigInt(id), index: 1, data })
    if (fault === 'duplicate') objects.push({ id: BigInt(100 + id), index: 1, data })
  }
  for (const [name, count] of [
    ['cus_eb_ptn', 17],
    ['cus_e_ptn', 33],
    ['cus_m_ptn', 40],
  ] as const) {
    if (fault === 'missing' && count === 33) continue
    const rows = Array.from({ length: count }, (_, i) => {
      const key = i === 1 && fault === 'invalid' ? '0' : String(i)
      return Buffer.concat([words(2), label(key), label('Option ' + i)])
    })
    if (count === 33) rows.reverse()
    if (count === 17) [rows[5], rows[6]] = [rows[6]!, rows[5]!]
    addTable(name, count, rows)
  }
  for (const name of ['cus_eyeslook', 'cus_necklook']) {
    const neck = name === 'cus_necklook'
    if (neck && fault === 'trackingMissing') continue
    const commands = [
      [1, 0, 0],
      ...Array.from({ length: 8 }, (_, i) => [1, i + 1, 1]),
      [neck ? 2 : 3, 0, 0],
    ]
    if (neck) commands.unshift([3, 0, 0])
    const rows = commands.map((command, i) => {
      const fields = [String(i), 'Track ' + i, ...command.map(String)]
      if (i === 2) {
        if (fault === 'trackingID') fields[0] = '0'
        if (fault === 'trackingPattern') fields[2] = '3'
        if (fault === 'trackingTarget') fields[3] = '8'
        if (fault === 'trackingRate') fields[4] = '0'
        if (fault === 'trackingRow') fields.pop()
        if (fault === 'trackingLabel') fields[1] = ''
      }
      return Buffer.concat([words(fields.length), ...fields.map((x) => label(x))])
    })
    if (!neck) rows.reverse()
    const header =
      fault === 'trackingHeader' ? Buffer.concat([words(1), label('Unexpected')]) : words(0)
    addTable(name, neck ? 11 : 10, [header, ...rows])
  }
  const selections = [
    ['17', 'BodyDetail', 'Body options'],
    ['0', 'FaceDetail', 'Another title'],
    [
      fault === 'detailID' ? '0' : '15',
      'FacePaint01',
      fault === 'detailName' ? '' : 'Face paint options',
    ],
  ]
  if (fault === 'detailMissing') selections.pop()
  if (fault === 'detailDuplicate') selections.push(selections[0]!)
  addTable('cus_selectlist', 44, [
    words(0),
    words(0),
    ...selections.map((entry, i) => {
      const row = [
        ...entry,
        '0',
        '0',
        '0',
        '0',
        '0',
        fault === 'detailFilter' && i === 0 ? '1' : '0',
      ]
      return Buffer.concat([words(row.length), ...row.map((x) => label(x))])
    }),
  ])
  return assembleScene({ prefix, classes: [script, menuType()], objects }).bundle
}

export function eyeList(fault?: Fault) {
  const columns = [
    'Kind',
    'ID',
    'Name',
    'EyesPtn',
    'EyeBase',
    'EyeHitomi',
    'EyeObjNo',
    'MainTexAB',
    'MainTex',
    'TileAnim',
    'SizeSpeed',
    'SizeWidth',
    'AngleSpeed',
    'Yurayura',
    'EpsTexAB',
    'EpsTex',
  ]
  if (fault === 'column') columns[0] = 'ID'
  const rows = Array.from({ length: 39 }, (_, i) => {
    const key = fault === 'row' && i === 1 ? 0 : i
    const row = [
      '0',
      String(i),
      'Source ' + i,
      String(i % 28),
      '1',
      '1',
      '0',
      '0',
      '0',
      '0/0/0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
    ]
    if (i === 2) {
      row[3] = '7'
      row[4] = '0'
      row[6] = '3'
      row[7] = 'chara/test.unity3d'
      row[8] = 'Stars'
      row[9] = '2/4/1'
      row[12] = '-.5'
      if (fault === 'morph') row[3] = '28'
      if (fault === 'slot') row[6] = '4'
      if (fault === 'tiles') row[9] = '0/2/0'
      if (fault === 'texture') row[7] = 'chara/../test.unity3d'
      if (fault === 'number') row[11] = 'Infinity'
    }
    if (i === 3) {
      row[14] = 'chara/light.unity3d'
      row[15] = 'Spark'
    }
    return Buffer.concat([encode(key), encode(row)])
  })
  return Buffer.concat([
    Buffer.of(0x86),
    encode('mark'),
    encode('\u3010ChaListData\u3011'),
    encode('categoryNo'),
    encode(2),
    encode('distributionNo'),
    encode(fault === 'distribution' ? 1 : 0),
    encode('filePath'),
    encode('Lists/00/cha_eyeset_00.bytes'),
    encode('dictList'),
    Buffer.of(0xde, 0, rows.length),
    ...rows,
    encode('lstKey'),
    encode(columns),
    Buffer.alloc(fault === 'trailing' ? 1 : 0),
  ])
}

export function characterList(name = 'cha_eyeset_00', bytes: Uint8Array = eyeList()) {
  return characterLists([[name, bytes]])
}

export function characterLists(records: readonly (readonly [string, Uint8Array])[]) {
  const { prefix } = sceneRecords()
  const { type, objects } = textAssets(records)
  return assembleScene({ prefix, classes: [type], objects }).bundle
}

export function textAssets(records: readonly (readonly [string, Uint8Array])[]) {
  const { field, string, build } = treeBuilder()
  field(0, 'TextAsset', 'Base')
  string(1, 'm_Name')
  string(1, 'm_Script')
  const type = Buffer.concat([words(49), Buffer.of(0, 255, 255), Buffer.alloc(16), build()])
  const objects = records.map(([name, bytes], index) => ({
    id: BigInt(index + 1),
    index: 0,
    data: Buffer.concat([
      label(name),
      words(bytes.length),
      bytes,
      Buffer.alloc((4 - (bytes.length % 4)) % 4),
    ]),
  }))
  return { type, objects }
}
