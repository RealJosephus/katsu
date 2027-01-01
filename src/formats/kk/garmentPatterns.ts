import { readCharacterList } from './characterList'

interface TextureRef {
  readonly archive: string
  readonly name: string
}

export interface GarmentPattern {
  readonly id: number
  readonly distribution: number
  readonly possess: number
  readonly label: string
  /** The empty pattern still has a thumbnail. */
  readonly main?: TextureRef
  readonly thumbnail: TextureRef
}

const columns = [
  'ID',
  'Kind',
  'Possess',
  'Name',
  'MainTexAB',
  'MainTex',
  'ThumbAB',
  'ThumbTex',
] as const
const lists = new Map<number, readonly number[]>([
  [0, Array.from({ length: 39 }, (_, id) => id)],
  [13, [39]],
  [50, [200, 201]],
  [53, [202]],
])

const knownIds = new Set([...lists.values()].flat())

export function isGarmentPattern(id: number) {
  return knownIds.has(id)
}

export function garmentPatternList(distribution: number) {
  const ids = lists.get(distribution)
  if (!ids) throw new Error('Unsupported Maker garment pattern distribution')
  const script = 'mt_pattern_' + String(distribution).padStart(2, '0')
  return { category: 430, distribution, script, columns, ids }
}

/** Resolve both references from the row. Texture suffixes and row positions
 * do not identify a pattern, even within the base list. */
export function readGarmentPatterns(data: Uint8Array, distribution: number) {
  const spec = garmentPatternList(distribution)
  return readCharacterList(data, spec, (id, get): GarmentPattern => {
    const label = get('Name')
    const possess = get('Possess')
    if (
      get('ID') !== String(id) ||
      get('Kind') !== '0' ||
      (possess !== '1' && possess !== '2') ||
      !label ||
      label.includes('\0')
    )
      throw new Error('Invalid Maker garment pattern ' + id)
    const main = { archive: get('MainTexAB'), name: get('MainTex') }
    const thumbnail = { archive: get('ThumbAB'), name: get('ThumbTex') }
    if (id === 0) {
      if (
        main.archive !== '0' ||
        main.name !== '0' ||
        thumbnail.archive !== 'chara/etc.unity3d' ||
        thumbnail.name !== 'thumb_none'
      )
        throw new Error('Invalid empty Maker garment pattern')
    } else if (
      main.archive !== 'chara/' + spec.script + '.unity3d' ||
      thumbnail.archive !== 'chara/thumb/' + spec.script + '.unity3d' ||
      !/^pattern[0-9]+$/.test(main.name) ||
      !/^thumb_pattern[0-9]+$/.test(thumbnail.name)
    )
      throw new Error('Invalid Maker garment pattern texture ' + id)
    return {
      id,
      distribution,
      possess: Number(possess),
      label,
      ...(id !== 0 && { main }),
      thumbnail,
    }
  })
}
