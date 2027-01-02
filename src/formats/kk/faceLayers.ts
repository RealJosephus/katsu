import { readLayerChoices, type AppearanceResource } from './appearanceRow'
import { makerHeadIds, type FaceFeatures } from './facePreset'

const definitions = {
  eyeshadow: {
    name: 'mt_eyeshadow',
    category: 401,
    column: 'EyeshadowTex',
    baseCount: 8,
    extraCount: 0,
    empty: 0,
  },
  cheek: {
    name: 'mt_cheek',
    category: 402,
    column: 'CheekTex',
    baseCount: 8,
    extraCount: 0,
    empty: 0,
  },
  lip: { name: 'mt_lip', category: 403, column: 'LipTex', baseCount: 7, extraCount: 0, empty: 0 },
  lipLine: {
    name: 'mt_lipline',
    category: 404,
    column: 'LiplineTex',
    baseCount: 7,
    extraCount: 0,
    empty: 0,
  },
  paint: {
    name: 'mt_face_paint',
    category: 405,
    column: 'PaintTex',
    baseCount: 24,
    extraCount: 3,
    empty: 0,
  },
  mole: {
    name: 'mt_mole',
    category: 415,
    column: 'MoleTex',
    baseCount: 4,
    extraCount: 0,
    empty: 0,
  },
  eyebrow: {
    name: 'mt_eyebrow',
    category: 406,
    column: 'EyebrowTex',
    baseCount: 15,
    extraCount: 2,
  },
  nose: {
    name: 'mt_nose',
    category: 414,
    column: 'NoseTex',
    baseCount: 5,
    extraCount: 2,
    empty: 4,
  },
  sclera: {
    name: 'mt_eye_white',
    category: 407,
    column: 'EyeWhiteTex',
    baseCount: 5,
    extraCount: 0,
  },
  iris: { name: 'mt_eye', category: 408, column: 'EyeTex', baseCount: 77, extraCount: 18 },
  gradient: {
    name: 'mt_eye_gradation',
    source: 'ColorMaskAB',
    category: 409,
    column: 'ColorMaskTex',
    baseCount: 4,
    extraCount: 0,
  },
  highlightUp: {
    name: 'mt_eye_hi_up',
    category: 410,
    column: 'EyeHiUpTex',
    baseCount: 41,
    extraCount: 12,
  },
  highlightDown: {
    name: 'mt_eye_hi_down',
    category: 411,
    column: 'EyeHiDownTex',
    baseCount: 26,
    extraCount: 9,
  },
  upper: {
    name: 'mt_eyeline_up',
    shadow: 'EyelineShadowTex',
    category: 412,
    column: 'EyelineUpTex',
    baseCount: 53,
    extraCount: 9,
  },
  lower: {
    name: 'mt_eyeline_down',
    emptyThumbnail: 21,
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
  function list(part: keyof typeof definitions) {
    return readLayerChoices(base, extra, definitions[part], 'face')
  }
  return {
    eyeshadow: list('eyeshadow'),
    cheek: list('cheek'),
    lip: list('lip'),
    lipLine: list('lipLine'),
    paint: list('paint'),
    mole: list('mole'),
    eyebrow: list('eyebrow'),
    nose: list('nose'),
    sclera: list('sclera'),
    iris: list('iris'),
    gradient: list('gradient'),
    highlightUp: list('highlightUp'),
    highlightDown: list('highlightDown'),
    upper: list('upper'),
    lower: list('lower'),
  }
}

export type FaceLayerLists = ReturnType<typeof readFaceLayerLists>

interface MakeupSelection {
  readonly eyeshadowId: number
  readonly cheekId: number
  readonly lipId: number
  readonly paintId: readonly [number, number]
  readonly lipLineId: number
  readonly moleId: number
}

/** Unlike eyelines, makeup images keep the archive and name from their row
 * on every head. Only a declared empty choice may clear a material slot. */
export function selectMakeupLayers(lists: FaceLayerLists, selected: MakeupSelection) {
  function image(part: 'eyeshadow' | 'cheek' | 'lip' | 'lipLine' | 'paint' | 'mole', id: number) {
    const row = lists[part].get(id)
    if (!row || row.id !== id || (row.main === null) !== (id === definitions[part].empty))
      throw new Error('Missing Maker ' + part + ' selection: ' + id)
    return row.main
  }
  return {
    eyeshadow: image('eyeshadow', selected.eyeshadowId),
    cheek: image('cheek', selected.cheekId),
    lip: image('lip', selected.lipId),
    lipLine: image('lipLine', selected.lipLineId),
    mole: image('mole', selected.moleId),
    first: image('paint', selected.paintId[0]),
    second: image('paint', selected.paintId[1]),
  }
}

/** Pupil indices 0 and 1 belong to the character's left and right eyes.
 * The two highlight maps are shared, regardless of the head prefab. */
export function selectIrisLayers(
  lists: FaceLayerLists,
  { pupil, hlUpId, hlDownId }: Pick<FaceFeatures, 'pupil' | 'hlUpId' | 'hlDownId'>,
) {
  function image(part: 'iris' | 'gradient' | 'highlightUp' | 'highlightDown', id: number) {
    const row = lists[part].get(id)
    if (!row?.main || row.id !== id) throw new Error('Missing Maker ' + part + ' selection: ' + id)
    return row.main
  }
  function eye({ id, gradMaskId }: FaceFeatures['pupil'][number]) {
    return { main: image('iris', id), gradient: image('gradient', gradMaskId) }
  }
  return {
    left: eye(pupil[0]),
    right: eye(pupil[1]),
    upper: image('highlightUp', hlUpId),
    lower: image('highlightDown', hlDownId),
  }
}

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
