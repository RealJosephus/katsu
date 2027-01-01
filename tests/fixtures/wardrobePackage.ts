import { archive } from '../assets/archive'

export const wardrobeSheet = 'abdata/list/characustom/fabric.csv'
export const wardrobeBundle = 'abdata/character/fabric.bundle'

export function patternSheet(rows: string, category = 430) {
  return Buffer.from(
    [
      category + ',extra',
      ' 9 ,',
      ' directory ,',
      'ID,Name,MainTexAB,MainTex,ThumbAB,ThumbTex',
      rows,
    ].join('\r\n'),
  )
}

export const clothRow = '37,Fabric,character/fabric.bundle,weave,character/icons.bundle,swatch'

export function wardrobeArchive(
  rows = clothRow,
  guid = 'sample.fabric',
  extra: Parameters<typeof archive>[0] = [],
) {
  return archive([
    { name: wardrobeBundle, bytes: Buffer.alloc(300000) },
    {
      name: 'manifest.xml',
      bytes: Buffer.from(
        '<manifest schema-ver="1"><guid>' + guid + '</guid><version>2</version></manifest>',
      ),
    },
    { name: wardrobeSheet, method: 8, bytes: patternSheet(rows) },
    ...extra,
  ]).bytes
}
