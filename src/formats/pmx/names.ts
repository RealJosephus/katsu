import { readPmx, type PmxModel } from './index'
import { maxWindow } from '../../io/source'

export function modelName(value: unknown) {
  if (typeof value !== 'string' || /[\ud800-\udfff]/u.test(value))
    throw new Error('Expected a valid Unicode model name')
  return value
}

const keys = ['name', 'nameEn'] as const
function edits(model: PmxModel, changes: ReadonlyMap<string, string>) {
  for (const [key, value] of changes) {
    if (key !== 'name' && key !== 'nameEn') throw new Error('Unknown PMX name field ' + key)
    modelName(value)
  }
  return keys.map((key) => {
    const text = model[key]
    const value = changes.get(key) ?? text.value
    const bytes = encode(model.encoding, value)
    if (bytes.length > 16 * 1024 * 1024) throw new RangeError('PMX name is too large')
    if (bytes.length !== text.length && (model.extraGlobals.length || model.tail.length))
      throw new Error('Cannot relocate unknown PMX data. Keep the original encoded name length.')
    return { key, text, value, bytes }
  })
}

function encode(encoding: PmxModel['encoding'], value: string) {
  if (encoding === 'utf-8') return new TextEncoder().encode(value)
  const data = new Uint8Array(value.length * 2)
  const view = new DataView(data.buffer)
  for (let i = 0; i < value.length; i++) view.setUint16(2 * i, value.charCodeAt(i), true)
  return data
}

export function renameModel(bytes: Uint8Array, changes: ReadonlyMap<string, string>) {
  const model = readPmx(bytes)
  const entries = edits(model, changes)
  if (entries.every((e) => e.value === e.text.value)) return new Uint8Array(bytes)
  const length = entries.reduce((n, e) => n + e.bytes.length - e.text.length, bytes.length)
  if (length > maxWindow) throw new RangeError('PMX exceeds the output window')
  const result = new Uint8Array(length)
  const view = new DataView(result.buffer)
  let offset = model.name.offset
  result.set(bytes.subarray(0, offset))
  for (const entry of entries) {
    view.setInt32(offset, entry.bytes.length, true)
    result.set(entry.bytes, offset + 4)
    offset += 4 + entry.bytes.length
  }
  result.set(bytes.subarray(model.comment.offset), offset)
  return result
}

function compare(a: Uint8Array, b: Uint8Array, label: string) {
  if (a.length !== b.length) throw new Error('Unexpected PMX ' + label + ' length')
  for (let i = 0; i < a.length; i++)
    if (a[i] !== b[i]) throw new Error('Unexpected PMX ' + label + ' change at ' + i)
}

export function verifyModel(
  before: Uint8Array,
  after: Uint8Array,
  changes: ReadonlyMap<string, string>,
) {
  const original = readPmx(before)
  const entries = edits(original, changes)
  const copy = readPmx(after)
  compare(before.subarray(0, original.name.offset), after.subarray(0, copy.name.offset), 'header')
  for (const { key, value, text } of entries) {
    const staged = copy[key]
    if (staged.value !== value) throw new Error('Wrong PMX ' + key)
    if (value === text.value)
      compare(
        before.subarray(text.offset, text.offset + 4 + text.length),
        after.subarray(staged.offset, staged.offset + 4 + staged.length),
        key,
      )
  }
  compare(before.subarray(original.comment.offset), after.subarray(copy.comment.offset), 'body')
}
