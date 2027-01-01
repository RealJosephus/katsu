import { encode } from '@msgpack/msgpack'

type Fault =
  | 'category'
  | 'distribution'
  | 'path'
  | 'column'
  | 'id'
  | 'kind'
  | 'possession'
  | 'label'
  | 'main'
  | 'thumbnail'
  | 'variant'
  | 'empty'

/** Change both column order and texture suffixes independently of the IDs. */
export function garmentList(distribution: number, ids: readonly number[], fault?: Fault) {
  const part = String(distribution).padStart(2, '0')
  const script = 'mt_pattern_' + part
  const columns = ['Kind', 'Name', 'ID', 'Possess', 'MainTex', 'ThumbTex', 'ThumbAB', 'MainTexAB']
  if (fault === 'column') columns[2] = 'Name'
  const rows = ids.map((id) => {
    const suffix = id === 36 ? 37 : id === 37 ? 36 : id
    const row = [
      '0',
      'Option ' + id,
      String(id),
      distribution ? '2' : '1',
      id ? 'pattern' + suffix : '0',
      id ? 'thumb_pattern' + suffix : 'thumb_none',
      id ? 'chara/thumb/' + script + '.unity3d' : 'chara/etc.unity3d',
      id ? 'chara/' + script + '.unity3d' : '0',
    ]
    if (fault === 'id') row[2] = '0' + id
    if (fault === 'kind') row[0] = '1'
    if (fault === 'possession') row[3] = '3'
    if (fault === 'label') row[1] = 'A\0B'
    if (fault === 'main') row[7] = 'chara/../' + script + '.unity3d'
    if (fault === 'thumbnail') row[6] = row[7]!
    if (fault === 'variant') row[4] += '_low'
    if (fault === 'empty' && id === 0) row[4] = 'pattern01'
    return Buffer.concat([encode(id), encode(row)])
  })
  return Buffer.concat([
    Buffer.of(0x86),
    encode('mark'),
    encode('\u3010ChaListData\u3011'),
    encode('categoryNo'),
    encode(fault === 'category' ? 2 : 430),
    encode('distributionNo'),
    encode(fault === 'distribution' ? 98 : distribution),
    encode('filePath'),
    encode('Lists/' + part + '/' + (fault === 'path' ? 'other' : script) + '.bytes'),
    encode('dictList'),
    Buffer.of(0xde, 0, rows.length),
    ...rows,
    encode('lstKey'),
    encode(columns),
  ])
}
