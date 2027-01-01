import { readCharacterList } from './characterList'
import { skinDetailIds, type SkinPart } from './skinDetails'
import { facePresetList, readFacePresetList } from './facePreset'

export const baseAppearance = ['bo_head_00', 'mt_face_detail_00', 'mt_body_detail_00'] as const
export const extraAppearance = ['bo_head_50', facePresetList] as const

export interface AppearanceResource {
  readonly archive: string
  readonly name: string
}

interface Choice {
  readonly id: number
  readonly label: string
  readonly thumbnail: AppearanceResource
}

export interface HeadChoice extends Choice {
  readonly possess: 1 | 2
  readonly manifest: string
  readonly prefab: AppearanceResource
  readonly material: AppearanceResource
  readonly shape: string
  readonly main: AppearanceResource
  readonly mask: AppearanceResource
  readonly preset: string
}

export interface DetailChoice extends Choice {
  readonly maps: { readonly normal: AppearanceResource; readonly line: AppearanceResource } | null
}

function resource(archive: string, name: string, expected: string): AppearanceResource {
  if (archive !== expected || !/^[a-zA-Z0-9_]+$/.test(name) || name === '0')
    throw new Error('Invalid Maker appearance resource')
  return { archive, name }
}

const common = ['ID', 'Kind', 'Possess', 'Name'] as const
const thumb = ['ThumbAB', 'ThumbTex'] as const
type Common = (typeof common)[number] | (typeof thumb)[number]

function choice(id: number, get: (key: Common) => string, archive: string): Choice {
  const label = get('Name')
  if (get('ID') !== String(id) || get('Kind') !== '0' || !label || label.includes('\0'))
    throw new Error('Invalid Maker appearance row')
  return { id, label, thumbnail: resource(get('ThumbAB'), get('ThumbTex'), archive) }
}

function heads(bytes: Uint8Array, distribution: 0 | 50, presets: ReadonlyMap<number, string>) {
  const script = distribution === 0 ? baseAppearance[0] : extraAppearance[0]
  const archive = 'chara/' + script + '.unity3d'
  const manifest = distribution === 0 ? 'abdata' : 'add50'
  const columns = [
    ...common,
    'MainManifest',
    'MainAB',
    'MainData',
    'ShapeAnime',
    'MatManifest',
    'MatAB',
    'MatData',
    'MainTexAB',
    'MainTex',
    'ColorMaskAB',
    'ColorMaskTex',
    ...thumb,
    ...(distribution === 50 ? ['Preset' as const] : []),
  ] as const
  return readCharacterList(
    bytes,
    { category: 100, distribution, script, columns, ids: distribution === 0 ? [0] : [200, 201] },
    (id, get): HeadChoice => {
      const preset = presets.get(id)
      const possess = distribution === 0 ? 1 : 2
      const shape = get('ShapeAnime')
      if (
        !preset ||
        (distribution === 50 && get('Preset') !== preset) ||
        get('Possess') !== String(possess) ||
        get('MainManifest') !== manifest ||
        get('MatManifest') !== manifest ||
        !/^[a-zA-Z0-9_]+$/.test(shape) ||
        shape === '0'
      )
        throw new Error('Invalid Maker head entry: ' + id)
      return {
        ...choice(id, get, 'chara/thumb/' + script + '.unity3d'),
        possess,
        manifest,
        shape,
        preset,
        prefab: resource(get('MainAB'), get('MainData'), archive),
        material: resource(get('MatAB'), get('MatData'), archive),
        main: resource(get('MainTexAB'), get('MainTex'), archive),
        mask: resource(get('ColorMaskAB'), get('ColorMaskTex'), archive),
      }
    },
  )
}

function details(bytes: Uint8Array, part: SkinPart) {
  const face = part === 'face'
  const script = face ? baseAppearance[1] : baseAppearance[2]
  const archive = 'chara/' + script + '.unity3d'
  return readCharacterList(
    bytes,
    {
      category: face ? 400 : 420,
      distribution: 0,
      script,
      columns: [...common, 'MainAB', 'NormallMapDetail', 'LineMask', ...thumb],
      ids: skinDetailIds[part],
    },
    (id, get): DetailChoice => {
      const row = choice(
        id,
        get,
        id === 0 ? 'chara/etc.unity3d' : 'chara/thumb/' + script + '.unity3d',
      )
      const path = get('MainAB'),
        normal = get('NormallMapDetail'),
        line = get('LineMask')
      if (get('Possess') !== '1' || (id === 0 && row.thumbnail.name !== 'thumb_none'))
        throw new Error('Invalid Maker detail entry: ' + id)
      // Both menus share the empty thumbnail. Only the face has empty maps.
      if (face && id === 0) {
        if (path !== '0' || normal !== '0' || line !== '0')
          throw new Error('Invalid empty face detail')
        return { ...row, maps: null }
      }
      return {
        ...row,
        maps: { normal: resource(path, normal, archive), line: resource(path, line, archive) },
      }
    },
  )
}

/** Preserve MessagePack insertion order within each distribution. A JS
 * object would enumerate integer properties in a different menu order. */
export function readAppearanceLists(
  base: ReadonlyMap<string, Uint8Array>,
  extra: ReadonlyMap<string, Uint8Array>,
) {
  function script(records: ReadonlyMap<string, Uint8Array>, key: string) {
    const bytes = records.get(key)
    if (!bytes) throw new Error('Missing Maker appearance list: ' + key)
    return bytes
  }
  const presets = readFacePresetList(script(extra, facePresetList))
  const primary = heads(script(base, baseAppearance[0]), 0, presets)
  const additional = heads(script(extra, extraAppearance[0]), 50, presets)
  return {
    heads: new Map([...primary, ...additional]),
    face: details(script(base, baseAppearance[1]), 'face'),
    body: details(script(base, baseAppearance[2]), 'body'),
  }
}

export type AppearanceLists = ReturnType<typeof readAppearanceLists>
