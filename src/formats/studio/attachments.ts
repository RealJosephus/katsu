import { tableInteger, type StudioTable } from './table'

export interface StudioAttachment {
  readonly number: number
  readonly group: number
  readonly reference: string
  readonly label: string
}

export function studioAttachmentTable(table: StudioTable) {
  if (!/^AccessoryPoint_\d+$/.test(table.name))
    throw new Error('Expected a Studio attachment table')
  const points = new Map<number, StudioAttachment>()
  for (let row = 1; row < table.rows.length; row++) {
    const [id, category, reference, label] = table.rows[row]!
    const number = tableInteger(id),
      group = tableInteger(category)
    if (number === undefined || group === undefined) continue
    if (!reference || reference.includes('/') || label === undefined || points.has(number))
      throw new Error('Invalid Studio attachment in ' + table.name + ' row ' + row)
    points.set(number, { number, group, reference, label })
  }
  return points
}
