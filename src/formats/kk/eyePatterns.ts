import { readCharacterList } from './characterList'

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
  return readCharacterList(
    data,
    {
      category: 2,
      distribution: 0,
      script: 'cha_eyeset_00',
      columns,
      ids: Array.from({ length: 39 }, (_, id) => id),
    },
    pattern,
  )
}
