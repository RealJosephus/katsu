import { encode } from '@msgpack/msgpack'
import { faceListBytes } from './facePreset'

type Fault = 'preset' | 'archive' | 'empty' | 'missing' | 'category'

function list(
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
      Buffer.of(0x80 + rows.length),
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
