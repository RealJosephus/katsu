import { PackedReader } from './pack'

interface CharacterList<Column extends string> {
  readonly category: number
  readonly distribution: number
  readonly script: string
  readonly columns: readonly Column[]
  readonly ids: readonly number[]
}

/** The row and column tables can arrive in either order. Preserve the source
 * row order separately from the numeric IDs stored on character cards. */
export function readCharacterList<Column extends string, Row>(
  data: Uint8Array,
  { category, distribution, script, columns, ids }: CharacterList<Column>,
  parse: (id: number, get: (key: Column) => string) => Row,
) {
  if (data.length > 1024 * 1024) throw new RangeError('Oversized Maker character list')
  const reader = new PackedReader(data, 0)
  const keys = new Map<string, number>()
  const rows = new Map<number, string[]>()
  const pending = new Set(ids)
  function strings() {
    if (reader.array() !== columns.length) reader.fail('Unexpected Maker column count')
    return columns.map(() => reader.string())
  }
  const required = new Set([
    'mark',
    'categoryNo',
    'distributionNo',
    'filePath',
    'lstKey',
    'dictList',
  ])
  reader.map((key) => {
    if (!required.delete(key)) reader.fail('Unexpected character list key')
    switch (key) {
      case 'mark':
        if (reader.string() !== '\u3010ChaListData\u3011') reader.fail('Not a character list')
        break
      case 'categoryNo':
        if (reader.natural() !== category) reader.fail('Unexpected character list category')
        break
      case 'distributionNo':
        if (reader.natural() !== distribution) reader.fail('Unexpected character list distribution')
        break
      case 'filePath': {
        const path = '/' + String(distribution).padStart(2, '0') + '/' + script + '.bytes'
        if (!reader.string().endsWith(path)) reader.fail('Unexpected character list path')
        break
      }
      case 'lstKey':
        strings().forEach((column, i) => keys.set(column, i))
        break
      case 'dictList':
        reader.naturalMap((id) => {
          if (!pending.delete(id)) reader.fail('Unexpected character list ID')
          rows.set(id, strings())
        })
        break
    }
  })
  reader.finish()
  if (required.size || pending.size || columns.some((key) => !keys.has(key)))
    reader.fail('Incomplete Maker character list')
  const result = new Map<number, Row>()
  for (const [id, row] of rows)
    result.set(
      id,
      parse(id, (key) => row[keys.get(key)!]!),
    )
  return result
}
