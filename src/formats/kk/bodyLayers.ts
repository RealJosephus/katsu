import { choice, readLayerChoices, thumb, type Choice } from './appearanceRow'
import { readCharacterList } from './characterList'

const layouts = 'bodypaint_layout_00'
const definitions = {
  paint: {
    name: 'mt_body_paint',
    category: 421,
    column: 'PaintTex',
    baseCount: 24,
    extraCount: 3,
    empty: 0,
  },
  tan: {
    name: 'mt_sunburn',
    category: 422,
    column: 'SunburnTex',
    baseCount: 9,
    extraCount: 0,
    empty: 0,
  },
  nipple: { name: 'mt_nip', category: 423, column: 'NipTex', baseCount: 7, extraCount: 0 },
  underhair: {
    name: 'mt_underhair',
    category: 424,
    column: 'UnderhairTex',
    baseCount: 14,
    extraCount: 0,
    empty: 0,
  },
} as const

export const baseBodyLayers = [
  layouts,
  ...Object.values(definitions).map(({ name }) => name + '_00'),
]
export const extraBodyLayers = [definitions.paint.name + '_50']

export interface BodyPaintLayout extends Choice {
  readonly initial: readonly [number, number, number, number]
  readonly center: readonly [number, number, number]
  readonly radius: readonly [number, number, number]
}

function readLayouts(bytes: Uint8Array): Map<number, BodyPaintLayout> {
  return readCharacterList(
    bytes,
    {
      category: 3,
      distribution: 0,
      script: layouts,
      columns: [
        'ID',
        'Kind',
        'Name',
        'PosX',
        'PosY',
        'Rot',
        'Scale',
        'CenterX',
        'MoveX',
        'CenterY',
        'MoveY',
        'CenterScale',
        'AddScale',
        ...thumb,
      ] as const,
      ids: Array.from({ length: 20 }, (_, i) => i),
    },
    (id, get) => {
      const row = choice(id, get, 'chara/thumb/' + layouts + '.unity3d')
      function number(key: Parameters<typeof get>[0]) {
        const raw = get(key)
        const n = Math.fround(Number(raw))
        if (!/^-?(?:\d+|\d*\.\d+)$/.test(raw) || !Number.isFinite(n))
          throw new Error('Invalid Maker body paint layout: ' + key)
        return n
      }
      const center = [number('CenterX'), number('CenterY'), number('CenterScale')] as const
      const radius = [number('MoveX'), number('MoveY'), number('AddScale')] as const
      if (radius.some((v, i) => v < 0 || !Number.isFinite(Math.fround(Math.abs(center[i]!) + v))))
        throw new Error('Invalid Maker body paint range')
      return {
        ...row,
        initial: [number('PosX'), number('PosY'), number('Rot'), number('Scale')] as const,
        center,
        radius,
      }
    },
  )
}

export function readBodyLayerLists(
  base: ReadonlyMap<string, Uint8Array>,
  extra: ReadonlyMap<string, Uint8Array>,
) {
  const bytes = base.get(layouts)
  if (!bytes) throw new Error('Missing Maker body paint layouts')
  function list(key: keyof typeof definitions) {
    return readLayerChoices(base, extra, definitions[key], 'body')
  }
  return {
    layouts: readLayouts(bytes),
    paint: list('paint'),
    tan: list('tan'),
    nipple: list('nipple'),
    underhair: list('underhair'),
  }
}
export type BodyLayerLists = ReturnType<typeof readBodyLayerLists>

interface BodySelection {
  readonly paintId: readonly [number, number]
  readonly paintLayoutId: readonly [number, number]
  readonly sunburnId: number
  readonly nipId: number
  readonly underhairId: number
}

export function selectBodyLayers(lists: BodyLayerLists, selected: BodySelection) {
  function image(key: keyof typeof definitions, id: number) {
    const row = lists[key].get(id)
    if (!row || row.id !== id || (row.main === null) !== (id === 0 && key !== 'nipple'))
      throw new Error('Missing Maker body ' + key + ' selection: ' + id)
    return row.main
  }
  function layout(i: 0 | 1) {
    const id = selected.paintLayoutId[i]
    const row = lists.layouts.get(id)
    if (!row || row.id !== id) throw new Error('Missing Maker body paint layout: ' + id)
    return row
  }
  return {
    layouts: [layout(0), layout(1)] as const,
    first: image('paint', selected.paintId[0]),
    second: image('paint', selected.paintId[1]),
    tan: image('tan', selected.sunburnId),
    nipple: image('nipple', selected.nipId)!,
    underhair: image('underhair', selected.underhairId),
  }
}
