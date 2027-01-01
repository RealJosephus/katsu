import { choice, common, resource, thumb, type AppearanceResource } from './appearanceRow'
import { readCharacterList } from './characterList'
import { makerHeadIds } from './facePreset'

const definitions = {
  eyebrow: {
    name: 'mt_eyebrow',
    category: 406,
    column: 'EyebrowTex',
    baseCount: 15,
    extraCount: 2,
  },
  nose: { name: 'mt_nose', category: 414, column: 'NoseTex', baseCount: 5, extraCount: 2 },
  sclera: {
    name: 'mt_eye_white',
    category: 407,
    column: 'EyeWhiteTex',
    baseCount: 5,
    extraCount: 0,
  },
  upper: {
    name: 'mt_eyeline_up',
    category: 412,
    column: 'EyelineUpTex',
    baseCount: 53,
    extraCount: 9,
  },
  lower: {
    name: 'mt_eyeline_down',
    category: 413,
    column: 'EyelineDownTex',
    baseCount: 22,
    extraCount: 0,
  },
} as const

export const baseFaceLayers = Object.values(definitions).map(({ name }) => name + '_00')
export const extraFaceLayers = Object.values(definitions).flatMap(({ name, extraCount }) =>
  extraCount ? [name + '_50'] : [],
)

export function readFaceLayerLists(
  base: ReadonlyMap<string, Uint8Array>,
  extra: ReadonlyMap<string, Uint8Array>,
) {
  function rows(part: keyof typeof definitions, distribution: 0 | 50) {
    const { name, category, column, baseCount, extraCount } = definitions[part]
    const additional = distribution === 50
    const possess = additional ? 2 : 1
    const script = name + (additional ? '_50' : '_00')
    const records = additional ? extra : base
    const count = additional ? extraCount : baseCount
    const archive = 'chara/' + script + '.unity3d'
    const bytes = records.get(script)
    if (!bytes) throw new Error('Missing Maker face layer list: ' + script)
    return readCharacterList(
      bytes,
      {
        category,
        distribution,
        script,
        columns: [
          ...common,
          'MainAB',
          column,
          ...(part === 'upper' ? ['EyelineShadowTex' as const] : []),
          ...thumb,
        ] as const,
        ids: Array.from({ length: count }, (_, id) => (additional ? 200 + id : id)),
      },
      (id, get) => {
        const empty = part === 'nose' && id === 4
        const none = empty || (part === 'lower' && id === 21)
        const row = choice(
          id,
          get,
          none ? 'chara/etc.unity3d' : 'chara/thumb/' + script + '.unity3d',
        )
        const path = get('MainAB')
        if (
          get('Possess') !== String(possess) ||
          (none && row.thumbnail.name !== 'thumb_none') ||
          (empty && (path !== '0' || get(column) !== '0'))
        )
          throw new Error('Invalid Maker face layer entry: ' + id)
        // The lower line's empty thumbnail still selects a real texture.
        const main = empty ? null : resource(path, get(column), archive)
        const shadow = part === 'upper' ? resource(path, get('EyelineShadowTex'), archive) : null
        if (shadow && shadow.name === main?.name) throw new Error('Duplicate Maker eyeline shadow')
        return { ...row, possess, main, shadow } as const
      },
    )
  }
  function list(part: keyof typeof definitions) {
    const records = rows(part, 0)
    if (definitions[part].extraCount)
      for (const [id, value] of rows(part, 50)) records.set(id, value)
    return records
  }
  return {
    eyebrow: list('eyebrow'),
    nose: list('nose'),
    sclera: list('sclera'),
    upper: list('upper'),
    lower: list('lower'),
  }
}

export type FaceLayerLists = ReturnType<typeof readFaceLayerLists>

interface Selection {
  readonly headId: number
  readonly eyebrowId: number
  readonly noseId: number
  readonly whiteId: number
  readonly eyelineUpId: number
  readonly eyelineDownId: number
}

/** Each supported additional head has a complete set of high-detail eye
 * maps. Brow and nose maps stay in the archive selected by their row. */
export function selectFaceLayers(lists: FaceLayerLists, selection: Selection) {
  const { headId, eyebrowId, noseId, eyelineUpId, eyelineDownId } = selection
  if (!makerHeadIds.some((id) => id === headId)) throw new Error('Unsupported Maker head ID')
  function entry(part: keyof FaceLayerLists, id: number) {
    const row = lists[part].get(id)
    if (!row || row.id !== id || (!row.main && !(part === 'nose' && id === 4)))
      throw new Error('Missing Maker ' + part + ' selection: ' + id)
    return row
  }
  function eye(map: AppearanceResource | null) {
    if (!map) throw new Error('Missing Maker eyeline map')
    return headId === 0
      ? map
      : {
          archive: map.archive.replace(/_00\.unity3d$/, '_50.unity3d'),
          name: map.name + '_' + headId,
        }
  }
  const upper = entry('upper', eyelineUpId)
  return {
    eyebrow: entry('eyebrow', eyebrowId).main!,
    nose: entry('nose', noseId).main,
    sclera: entry('sclera', selection.whiteId).main!,
    upper: eye(upper.main),
    shadow: eye(upper.shadow),
    lower: eye(entry('lower', eyelineDownId).main),
  }
}
