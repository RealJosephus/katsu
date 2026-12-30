import { PackedReader } from './pack'

interface TextureRef {
  readonly archive: string
  readonly name: string
}

export interface EyePattern {
  readonly id: number
  readonly morph: number
  readonly showBase: boolean
  readonly showIris: boolean
  readonly overlay?: TextureRef
  readonly special?: {
    readonly slot: number
    readonly texture: TextureRef
    readonly tiles: readonly number[]
    readonly sizeSpeed: number
    readonly sizeWidth: number
    readonly angleSpeed: number
    readonly sway: number
  }
}

const columns = [
  'ID',
  'Kind',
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
] as const
type Column = (typeof columns)[number]

function pattern(id: number, get: (key: Column) => string): EyePattern {
  function fail(key: Column): never {
    throw new Error('Invalid Maker eye pattern ' + id + ' at ' + key)
  }
  function integer(key: Column, max: number) {
    const text = get(key)
    if (!/^(0|[1-9]\d*)$/.test(text) || Number(text) > max) fail(key)
    return Number(text)
  }
  function scalar(key: Column) {
    const text = get(key)
    const value = Math.fround(Number(text))
    if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text) || !Number.isFinite(value)) fail(key)
    return value
  }
  function texture(path: 'MainTexAB' | 'EpsTexAB', key: 'MainTex' | 'EpsTex') {
    const archive = get(path),
      name = get(key)
    if (archive === '0' && name === '0') return
    if (
      !/^chara\/[a-zA-Z0-9_]+\.unity3d$/.test(archive) ||
      name === '0' ||
      !/^[a-zA-Z0-9_]+$/.test(name)
    )
      fail(key)
    return { archive, name }
  }
  if (integer('ID', 38) !== id || integer('Kind', 0) !== 0 || !get('Name')) fail('ID')
  const morph = integer('EyesPtn', 27)
  const showBase = !!integer('EyeBase', 1),
    showIris = !!integer('EyeHitomi', 1)
  const slot = integer('EyeObjNo', 3)
  const main = texture('MainTexAB', 'MainTex')
  const overlay = texture('EpsTexAB', 'EpsTex')
  const tile = get('TileAnim')
  if (!/^\d{1,3}\/\d{1,3}\/\d{1,3}$/.test(tile)) fail('TileAnim')
  const tiles = tile.split('/').map(Number)
  const sizeSpeed = scalar('SizeSpeed'),
    sizeWidth = scalar('SizeWidth'),
    angleSpeed = scalar('AngleSpeed'),
    sway = scalar('Yurayura')
  if (
    !!main !== !!slot ||
    tiles.some((v) => !!v !== !!slot) ||
    (!slot && (sizeSpeed || sizeWidth || angleSpeed || sway))
  )
    fail('EyeObjNo')
  return {
    id,
    morph,
    showBase,
    showIris,
    ...(overlay && { overlay }),
    ...(main && {
      special: { slot: slot - 1, texture: main, tiles, sizeSpeed, sizeWidth, angleSpeed, sway },
    }),
  }
}

/** The base character list contains six more IDs than the Maker menu.
 * Keep the list keyed by ID. Display labels can differ across the two sources. */
export function readEyePatterns(data: Uint8Array) {
  if (data.length > 1024 * 1024) throw new RangeError('Oversized Maker eye list')
  const reader = new PackedReader(data, 0)
  const keys = new Map<string, number>(),
    rows = new Map<number, string[]>()
  function strings() {
    if (reader.array() !== columns.length) reader.fail('Unexpected Maker eye column count')
    return columns.map(() => reader.string())
  }
  const required = new Set([
    'mark',
    'categoryNo',
    'distributionNo',
    'filePath',
    'lstKey',
    'dictList',
  ])
  reader.map((key) => {
    if (!required.delete(key)) reader.fail('Unexpected character list key')
    switch (key) {
      case 'mark':
        if (reader.string() !== '\u3010ChaListData\u3011') reader.fail('Not a character list')
        break
      case 'categoryNo':
        if (reader.natural() !== 2) reader.fail('Expected eye patterns')
        break
      case 'distributionNo':
        if (reader.natural() !== 0) reader.fail('Expected base character list')
        break
      case 'filePath':
        if (!reader.string().endsWith('/00/cha_eyeset_00.bytes'))
          reader.fail('Unexpected eye list path')
        break
      case 'lstKey':
        strings().forEach((key, i) => keys.set(key, i))
        break
      case 'dictList':
        reader.naturalMap((id) => {
          if (id >= 39) reader.fail('Unexpected Maker eye ID')
          rows.set(id, strings())
        })
        break
    }
  })
  reader.finish()
  if (required.size || rows.size !== 39 || columns.some((key) => !keys.has(key)))
    reader.fail('Incomplete Maker eye list')
  const result = new Map<number, EyePattern>()
  for (const [id, row] of rows)
    result.set(
      id,
      pattern(id, (key) => row[keys.get(key)!]!),
    )
  return result
}
