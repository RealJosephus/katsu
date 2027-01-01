import { wardrobeDefault, wardrobeInteger } from './wardrobeDetail'

export type WardrobeMask = 'bodyMask' | 'braMask' | 'innerMask'

/** LoadAlphaMaskTexture uses the supplying garment's list, independently
 * of the receiver's UV settings and the main prefab bundle. */
export function garmentMask(
  category: number,
  columns: readonly string[],
  fields: readonly string[],
  usage: WardrobeMask,
  detail: 'high' | 'low' = 'high',
  forceHighPoly = false,
  sex?: 0 | 1,
) {
  const inner = usage === 'innerMask'
  if (inner ? category !== 211 : category !== 105 && category !== 200 && category !== 210)
    throw new Error('Invalid wardrobe mask supplier')
  const key = inner ? 'OverInnerMask' : usage === 'bodyMask' ? 'OverBodyMask' : 'OverBraMask'
  const cell = (key: string) => fields[columns.lastIndexOf(key)] ?? '0'
  const bundle = cell(key + 'AB')
  const name = cell(key)
  if (bundle === '0' || name === '0' || wardrobeDefault(category, columns, fields, sex)) return null
  const requested = detail === 'low' ? name + '_low' : name
  return {
    bundle,
    asset: forceHighPoly && requested.endsWith('_low') ? requested.slice(0, -4) : requested,
  }
}

// ChangeClothesBot uses these original game IDs only when the list
// predates HideShorts. A package's saved slot is not its runtime ID.
const covers = new Set([2, 3, 9, 16, 22, 25, 28, 29, 30, 32, 34, 35, 45])

export function garmentRegistration(
  category: number,
  columns: readonly string[],
  fields: readonly string[],
  runtimeId?: number,
) {
  const cell = (key: string) => fields[columns.lastIndexOf(key)]
  const integer = (key: string) => wardrobeInteger(columns, fields, key)
  const coordinate = cell('Coordinate')
  const cover = cell('HideShorts')
  const uv = cell('MabUV')
  const stateType = category >= 200 ? 3 : integer('StateType')
  if (stateType < 0 || stateType > 255) throw new Error('Invalid clothing state type')
  return {
    category,
    stateType,
    kind: integer('Kind'),
    // The visibility and loading paths read Coordinate differently.
    notBot: category === 105 && integer('Coordinate') === 2,
    suppressPartner: (category === 105 || category === 107) && coordinate === '2',
    notBra: integer('NotBra') === 1,
    hideShorts:
      category === 106 &&
      (cover === undefined ? runtimeId !== undefined && covers.has(runtimeId) : cover === '1'),
    doubleBraMask:
      category === 107 && (uv === undefined ? integer('Coordinate') === 2 : uv === '1'),
  }
}

export type GarmentRegistration = ReturnType<typeof garmentRegistration>
