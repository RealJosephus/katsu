import { readCharacterList } from './characterList'

export interface AppearanceResource {
  readonly archive: string
  readonly name: string
}

export interface Choice {
  readonly id: number
  readonly label: string
  readonly thumbnail: AppearanceResource
}

export function resource(archive: string, name: string, expected: string): AppearanceResource {
  if (archive !== expected || !/^[a-zA-Z0-9_]+$/.test(name) || name === '0')
    throw new Error('Invalid Maker appearance resource')
  return { archive, name }
}

export const common = ['ID', 'Kind', 'Possess', 'Name'] as const
export const thumb = ['ThumbAB', 'ThumbTex'] as const
type Common = Exclude<(typeof common)[number], 'Possess'> | (typeof thumb)[number]

export function choice(id: number, get: (key: Common) => string, archive: string): Choice {
  const label = get('Name')
  if (get('ID') !== String(id) || get('Kind') !== '0' || !label || label.includes('\0'))
    throw new Error('Invalid Maker appearance row')
  return { id, label, thumbnail: resource(get('ThumbAB'), get('ThumbTex'), archive) }
}

interface LayerList {
  readonly name: string
  readonly category: number
  readonly column: string
  readonly baseCount: number
  readonly extraCount: number
  readonly empty?: number
  readonly emptyThumbnail?: number
  readonly source?: string
  readonly shadow?: string
}

/** Preserve list order and the actual image names. Item zero is only
 * empty for categories that explicitly define an empty entry. */
export function readLayerChoices(
  base: ReadonlyMap<string, Uint8Array>,
  extra: ReadonlyMap<string, Uint8Array>,
  definition: LayerList,
  region: 'face' | 'body',
) {
  function rows(distribution: 0 | 50) {
    const { name, category, column, baseCount, extraCount } = definition
    const additional = distribution === 50
    const possess = additional ? 2 : 1
    const script = name + (additional ? '_50' : '_00')
    const records = additional ? extra : base
    const count = additional ? extraCount : baseCount
    const archive = 'chara/' + script + '.unity3d'
    const source = definition.source ?? 'MainAB'
    const bytes = records.get(script)
    if (!bytes) throw new Error('Missing Maker ' + region + ' layer list: ' + script)
    return readCharacterList(
      bytes,
      {
        category,
        distribution,
        script,
        columns: [
          ...common,
          source,
          column,
          ...(definition.shadow ? [definition.shadow] : []),
          ...thumb,
        ] as const,
        ids: Array.from({ length: count }, (_, id) => (additional ? 200 + id : id)),
      },
      (id, get) => {
        const empty = id === definition.empty
        const none = empty || id === definition.emptyThumbnail
        const row = choice(
          id,
          get,
          none ? 'chara/etc.unity3d' : 'chara/thumb/' + script + '.unity3d',
        )
        const path = get(source)
        if (
          get('Possess') !== String(possess) ||
          (none && row.thumbnail.name !== 'thumb_none') ||
          (empty && (path !== '0' || get(column) !== '0'))
        )
          throw new Error('Invalid Maker ' + region + ' layer entry: ' + id)
        // The lower line's empty thumbnail still selects a real texture.
        const main = empty ? null : resource(path, get(column), archive)
        const shadow = definition.shadow ? resource(path, get(definition.shadow), archive) : null
        if (shadow && shadow.name === main?.name) throw new Error('Duplicate Maker eyeline shadow')
        return { ...row, possess, main, shadow } as const
      },
    )
  }
  const records = rows(0)
  if (definition.extraCount) for (const [id, value] of rows(50)) records.set(id, value)
  return records
}
