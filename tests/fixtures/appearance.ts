import { encode } from '@msgpack/msgpack'
import { faceListBytes } from './facePreset'

type Fault = 'preset' | 'archive' | 'empty' | 'missing' | 'category'

export function list(
  script: string,
  category: number,
  rows: Record<string, string>[],
): [string, Uint8Array] {
  const distribution = script.slice(-2)
  const columns = Object.keys(rows[0]!).reverse()
  const data = rows.flatMap((row) => [encode(Number(row.ID)), encode(columns.map((c) => row[c]))])
  return [
    script,
    Buffer.concat([
      Buffer.of(0x86),
      encode('mark'),
      encode('\u3010ChaListData\u3011'),
      encode('categoryNo'),
      encode(category),
      encode('distributionNo'),
      encode(Number(distribution)),
      encode('filePath'),
      encode('Lists/' + distribution + '/' + script + '.bytes'),
      encode('dictList'),
      rows.length < 16
        ? Buffer.of(0x80 + rows.length)
        : Buffer.of(0xde, rows.length >> 8, rows.length & 255),
      ...data,
      encode('lstKey'),
      encode(columns),
    ]),
  ]
}

export function appearanceLists(fault?: Fault) {
  function head(id: number) {
    const archive = 'bo_head_' + (id ? '50' : '00') + '.unity3d'
    const manifest = id ? 'add50' : 'abdata'
    return {
      ID: String(id),
      Name: 'Head ' + id,
      Kind: '0',
      Possess: id ? '2' : '1',
      MainManifest: manifest,
      MainAB: 'chara/' + archive,
      MainData: 'Head' + id,
      ShapeAnime: 'Shape' + id,
      MatManifest: manifest,
      MatAB: 'chara/' + archive,
      MatData: 'Face' + id,
      MainTexAB: 'chara/' + archive,
      MainTex: 'Main' + id,
      ColorMaskAB: 'chara/' + archive,
      ColorMaskTex: 'Mask' + id,
      ThumbAB: 'chara/thumb/' + archive,
      ThumbTex: 'Icon' + id,
      ...(id && { Preset: 'preset_head_' + (id === 201 || fault === 'preset' ? '03' : '02') }),
    }
  }
  function detail(face: boolean, id: number) {
    const archive = (face ? 'mt_face_detail_00' : 'mt_body_detail_00') + '.unity3d'
    const none = face && id === 0 && fault !== 'empty'
    return {
      ID: String(id),
      Name: 'Detail ' + id,
      Kind: '0',
      Possess: '1',
      MainAB: none ? '0' : 'chara/' + archive,
      NormallMapDetail: none ? '0' : 'Normal' + id,
      LineMask: none || (fault === 'missing' && !face && !id) ? '0' : 'Line' + id,
      ThumbAB:
        id === 0
          ? 'chara/etc.unity3d'
          : (fault === 'archive' ? 'chara/' : 'chara/thumb/') + archive,
      ThumbTex: id === 0 ? 'thumb_none' : 'Detail' + id,
    }
  }
  const base = [
    list(
      'mt_face_detail_00',
      fault === 'category' ? 420 : 400,
      [0, 3, 5, 1, 2, 4].map((id) => detail(true, id)),
    ),
    list('bo_head_00', 100, [head(0)]),
    list(
      'mt_body_detail_00',
      420,
      [0, 2, 3, 1].map((id) => detail(false, id)),
    ),
  ]
  const extra: [string, Uint8Array][] = [
    ['face_preset_50', faceListBytes()],
    list('bo_head_50', 100, [head(201), head(200)]),
  ]
  return { base, extra }
}

export function faceLayerLists(
  additional = false,
  fault?: 'nose' | 'shadow' | 'eye' | 'icon' | 'source' | 'id',
) {
  function lines(name: string, category: number, column: string, count: number, blank?: number) {
    const script = 'mt_' + name + (additional ? '_50' : '_00')
    const rows = Array.from({ length: count }, (_, index) => {
      const id = count - index - 1 + (additional ? 200 : 0)
      const empty = category !== 413 && id === blank
      const none = id === blank
      return {
        ID: String(id),
        Name: 'Line ' + id,
        Kind: '0',
        Possess: additional ? '2' : '1',
        [category === 409 ? 'ColorMaskAB' : 'MainAB']: empty
          ? '0'
          : 'chara/' +
            (fault === 'source' && category === 412 ? 'mt_eyeline_up_50' : script) +
            '.unity3d',
        [column]:
          (empty && (category !== 414 || fault !== 'nose')) ||
          (none && category === 413 && fault === 'eye')
            ? '0'
            : 'Main_' + id,
        ...(category === 412 && {
          EyelineShadowTex: (fault === 'shadow' ? 'Main_' : 'Shade_') + id,
        }),
        ThumbAB: none ? 'chara/etc.unity3d' : 'chara/thumb/' + script + '.unity3d',
        ThumbTex: none && fault !== 'icon' ? 'thumb_none' : 'Icon_' + id,
      }
    })
    if (fault === 'id' && category === 412) rows.shift()
    return list(script, category, rows)
  }
  if (additional)
    return new Map([
      lines('face_paint', 405, 'PaintTex', 3),
      lines('eye', 408, 'EyeTex', 18),
      lines('eye_hi_up', 410, 'EyeHiUpTex', 12),
      lines('eye_hi_down', 411, 'EyeHiDownTex', 9),
      lines('eyeline_up', 412, 'EyelineUpTex', 9),
      lines('nose', 414, 'NoseTex', 2),
      lines('eyebrow', 406, 'EyebrowTex', 2),
    ])
  return new Map([
    lines('eyeshadow', 401, 'EyeshadowTex', 8, 0),
    lines('cheek', 402, 'CheekTex', 8, 0),
    lines('lip', 403, 'LipTex', 7, 0),
    lines('lipline', 404, 'LiplineTex', 7, 0),
    lines('face_paint', 405, 'PaintTex', 24, 0),
    lines('mole', 415, 'MoleTex', 4, 0),
    lines('eyeline_up', 412, 'EyelineUpTex', 53),
    lines('nose', 414, 'NoseTex', 5, 4),
    lines('eyebrow', 406, 'EyebrowTex', 15),
    lines('eyeline_down', 413, 'EyelineDownTex', 22, 21),
    lines('eye_white', 407, 'EyeWhiteTex', 5),
    lines('eye', 408, 'EyeTex', 77),
    lines('eye_gradation', 409, 'ColorMaskTex', 4),
    lines('eye_hi_up', 410, 'EyeHiUpTex', 41),
    lines('eye_hi_down', 411, 'EyeHiDownTex', 26),
  ])
}
