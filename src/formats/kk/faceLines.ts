import { choice, common, resource, thumb, type AppearanceResource } from './appearanceRow'
import { readCharacterList } from './characterList'
import { makerHeadIds } from './facePreset'

const definitions = {
  eyebrow: ['mt_eyebrow_00', 406, 'EyebrowTex', 15],
  nose: ['mt_nose_00', 414, 'NoseTex', 5],
  upper: ['mt_eyeline_up_00', 412, 'EyelineUpTex', 53],
  lower: ['mt_eyeline_down_00', 413, 'EyelineDownTex', 22],
} as const

export const faceLineScripts = Object.values(definitions).map(([name]) => name)

export function readFaceLineLists(records: ReadonlyMap<string, Uint8Array>) {
  function list(part: keyof typeof definitions) {
    const [script, category, column, count] = definitions[part]
    const archive = 'chara/' + script + '.unity3d'
    const bytes = records.get(script)
    if (!bytes) throw new Error('Missing Maker face line list: ' + script)
    return readCharacterList(
      bytes,
      {
        category,
        distribution: 0,
        script,
        columns: [
          ...common,
          'MainAB',
          column,
          ...(part === 'upper' ? ['EyelineShadowTex' as const] : []),
          ...thumb,
        ] as const,
        ids: Array.from({ length: count }, (_, id) => id),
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
          get('Possess') !== '1' ||
          (none && row.thumbnail.name !== 'thumb_none') ||
          (empty && (path !== '0' || get(column) !== '0'))
        )
          throw new Error('Invalid Maker face line entry: ' + id)
        // The lower line's empty thumbnail still selects a real texture.
        const main = empty ? null : resource(path, get(column), archive)
        const shadow = part === 'upper' ? resource(path, get('EyelineShadowTex'), archive) : null
        if (shadow && shadow.name === main?.name) throw new Error('Duplicate Maker eyeline shadow')
        return { ...row, main, shadow }
      },
    )
  }
  return {
    eyebrow: list('eyebrow'),
    nose: list('nose'),
    upper: list('upper'),
    lower: list('lower'),
  }
}

export type FaceLineLists = ReturnType<typeof readFaceLineLists>

interface Selection {
  readonly headId: number
  readonly eyebrowId: number
  readonly noseId: number
  readonly eyelineUpId: number
  readonly eyelineDownId: number
}

/** Each supported additional head has a complete set of high-detail eye
 * maps. The brow and nose always come from the base lists. */
export function selectFaceLines(lists: FaceLineLists, selection: Selection) {
  const { headId, eyebrowId, noseId, eyelineUpId, eyelineDownId } = selection
  if (!makerHeadIds.some((id) => id === headId)) throw new Error('Unsupported Maker head ID')
  function entry(part: keyof FaceLineLists, id: number) {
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
    upper: eye(upper.main),
    shadow: eye(upper.shadow),
    lower: eye(entry('lower', eyelineDownId).main),
  }
}
