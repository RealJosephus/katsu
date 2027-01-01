import { wardrobeInteger } from './wardrobeDetail'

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
