import { encode } from '@msgpack/msgpack'
import { characterList } from '../assets/patternFixture'
import { sampleCard } from './kk'

// Generated independently of the reader. Both row order and column order
// differ from the stock archive, and the head numbers are not row indices.
export function faceListBytes(archive = 'chara/face_preset_50.unity3d') {
  const rows = [
    [201, '03'],
    [0, '00'],
    [200, '02'],
  ] as const
  const parts = rows.flatMap(([id, suffix]) => [
    encode(id),
    encode(['Sample', '1', String(id), '0', 'preset_head_' + suffix, archive, 'add50']),
  ])
  return Uint8Array.from(
    Buffer.concat([
      Buffer.of(0x86),
      encode('mark'),
      encode('\u3010ChaListData\u3011'),
      encode('categoryNo'),
      encode(416),
      encode('distributionNo'),
      encode(50),
      encode('filePath'),
      encode('Lists/50/face_preset_50.bytes'),
      encode('dictList'),
      Buffer.of(0x83),
      ...parts,
      encode('lstKey'),
      encode(['Name', 'Possess', 'ID', 'Kind', 'MainData', 'MainAB', 'MainManifest']),
    ]),
  )
}

export function faceRecord(headId: number, reset: boolean) {
  const value = reset ? 0.125 : 0.625
  const id = reset ? 250 : 4
  const color = [0.125, value, 0.375, 0.75]
  const eye = {
    id,
    baseColor: color,
    subColor: color,
    gradMaskId: id,
    gradBlend: value,
    gradOffsetY: 0.375,
    gradScale: 0.875,
  }
  return {
    version: '0.0.2',
    shapeValueFace: Array.from({ length: 52 }, (_, i) => value + i / 256),
    headId,
    skinId: id,
    detailId: id,
    detailPower: value,
    cheekGlossPower: value,
    eyebrowId: id,
    eyebrowColor: color,
    noseId: id,
    pupil: [eye, { ...eye, id: 8 }],
    hlUpId: id,
    hlUpColor: color,
    hlDownId: id,
    hlDownColor: color,
    whiteId: id,
    whiteBaseColor: color,
    whiteSubColor: color,
    pupilWidth: value,
    pupilHeight: value,
    pupilX: value,
    pupilY: value,
    hlUpY: reset ? 0.5 : 0.25,
    hlDownY: reset ? 0.5 : 0.75,
    eyelineUpId: id,
    eyelineUpWeight: value,
    eyelineDownId: id,
    eyelineColor: color,
    moleId: id,
    moleColor: color,
    moleLayout: color,
    lipLineId: id,
    lipLineColor: color,
    lipGlossPower: value,
    doubleTooth: reset,
    baseMakeup: {
      version: '0.0.0',
      eyeshadowId: id,
      eyeshadowColor: color,
      cheekId: id,
      cheekColor: color,
      lipId: id,
      lipColor: color,
      paintId: [id, 1],
      paintColor: [color, color],
      paintLayout: [color, color],
    },
    foregroundEyes: reset ? 1 : 0,
    foregroundEyebrow: reset ? 2 : 1,
  }
}

export function presetRecord(head: number) {
  return {
    ...faceRecord(head, true),
    version: '0.0.1',
    hlUpX: 0.125,
    hlDownX: 0.875,
    hlUpScale: 0.375,
    hlDownScale: 0.625,
    hlUpY: 0.25,
    hlDownY: 0.75,
  }
}

export function faceArchives(head: number, record = presetRecord(head)) {
  const name = new Map([
    [0, '00'],
    [200, '02'],
    [201, '03'],
  ]).get(head)
  return {
    list: characterList('face_preset_50', faceListBytes()),
    archive: characterList('preset_head_' + name, encode(record, { forceFloat32: true })),
  }
}

export function faceCard(
  head: number,
  reset: boolean,
  edition: 'KK' | 'KK SP' | 'KKS' = 'KK',
  extension?: Uint8Array,
  extra: Record<string, unknown> = {},
  body: Record<string, unknown> = {},
) {
  const card = sampleCard(
    edition,
    false,
    undefined,
    { ...faceRecord(head, reset), ...extra },
    { drawAddLine: true, detailPower: 0.375, skinGlossPower: 0.875, ...body },
    undefined,
    extension,
    0,
  )
  return Uint8Array.from([...card, 9, 0, 5, 6])
}
