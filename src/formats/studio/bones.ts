import type { StudioTable } from './table'

export interface StudioBoneEntry {
  readonly number: number
  readonly bone: string
  readonly label: string
  readonly group: number
  readonly level: number
  readonly table: number
  readonly row: number
}

function integer(value: string | undefined) {
  if (value === undefined || !/^[+-]?\d+$/.test(value.trim())) return
  const n = Number(value)
  if (n >= -2147483648 && n <= 2147483647) return n
}

/** Use the caller's load order. Later definitions replace whole rows by management number. */
export function studioBoneTable(tables: readonly StudioTable[]) {
  const entries = new Map<number, StudioBoneEntry>()
  const replaced: StudioBoneEntry[] = []
  const skipped: { table: number; row: number }[] = []
  for (const [table, source] of tables.entries()) {
    if (!/^Bone_\d+$/.test(source.name)) throw new Error('Expected a Studio bone table')
    for (let row = 1; row < source.rows.length; row++) {
      const values = source.rows[row]!
      const number = integer(values[0])
      const bone = values[1]
      if (number === undefined || !bone) {
        skipped.push({ table, row })
        continue
      }
      const group = integer(values[3]),
        level = integer(values[4])
      if (
        group === undefined ||
        group < 0 ||
        group > 13 ||
        level === undefined ||
        level < 0 ||
        level > 2
      )
        throw new Error('Unsupported Studio FK classification in ' + source.name + ' row ' + row)
      const previous = entries.get(number)
      if (previous) replaced.push(previous)
      entries.set(number, { number, bone, label: values[2]!, group, level, table, row })
    }
  }
  return { entries, replaced, skipped }
}
