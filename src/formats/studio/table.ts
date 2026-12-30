import { readObjectLinks } from '../../assets/objectLinks'
import { objectLayout } from '../../assets/objectLinksLayout'
import { locateObject, type SerializedFile, type SerializedType } from '../../assets/serialized'
import { assertOrigin, type ByteSource, type Span } from '../../io/source'

export interface StudioTable {
  readonly pathId: bigint
  readonly range: Span
  readonly name: string
  readonly rows: readonly (readonly string[])[]
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

export function tableInteger(value: string | undefined) {
  if (value === undefined || !/^[+-]?\d+$/.test(value.trim())) return
  const n = Number(value)
  if (n >= -2147483648 && n <= 2147483647) return n
}

// ExcelData uses a vector of Param records, each with a separate vector of strings.
function matches(type: SerializedType, pathId: bigint) {
  const { nodes, range } = type
  if (
    type.classId !== 114 ||
    !nodes ||
    !nodes.some((n) => n.level === 1 && n.name === 'list' && n.type === 'Param')
  )
    return false
  const root = objectLayout(nodes, range.offset, pathId)
  const [owner, enabled, script, name, list] = root.children
  const array = list?.children[0]
  const row = array?.children[1]
  const cells = row?.children[0]
  const inner = cells?.children[0]
  return (
    root.node.type === 'MonoBehaviour' &&
    root.children.length === 5 &&
    owner?.node.type === 'PPtr<GameObject>' &&
    owner.node.name === 'm_GameObject' &&
    enabled?.node.type === 'UInt8' &&
    enabled.node.name === 'm_Enabled' &&
    enabled.aligned &&
    script?.node.type === 'PPtr<MonoScript>' &&
    script.node.name === 'm_Script' &&
    name?.node.type === 'string' &&
    name.node.name === 'm_Name' &&
    list?.node.type === 'Param' &&
    list.node.name === 'list' &&
    list.children.length === 1 &&
    array?.node.type === 'Array' &&
    row?.node.type === 'Param' &&
    row.children.length === 1 &&
    cells?.node.type === 'vector' &&
    cells.node.name === 'list' &&
    cells.children.length === 1 &&
    inner?.node.type === 'Array' &&
    inner.children[1]?.node.type === 'string'
  )
}

function decode(bytes: Uint8Array, range: Span, little: boolean, name: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 28
  function fail(reason: string): never {
    throw new Error('Studio table ' + name + ' at byte ' + (range.offset + offset) + ': ' + reason)
  }
  function count(limit: number) {
    if (offset + 4 > bytes.length) fail('Truncated count')
    const n = view.getInt32(offset, little)
    offset += 4
    if (n < 0 || n > limit) fail('Invalid count')
    return n
  }
  function text() {
    const length = count(1024 * 1024)
    const start = offset
    offset += Math.ceil(length / 4) * 4
    if (offset > bytes.length) fail('Truncated string')
    try {
      return utf8.decode(bytes.subarray(start, start + length))
    } catch {
      return fail('Invalid UTF-8 string')
    }
  }
  if (text() !== name) fail('Mismatched name')
  const rows: string[][] = []
  let remaining = 262144
  for (let n = count(65536); n > 0; n--) {
    const size = count(Math.min(remaining, 4096))
    remaining -= size
    rows.push(Array.from({ length: size }, text))
  }
  if (offset !== bytes.length) fail('Unexpected trailing bytes')
  return rows
}

/** Read one named ExcelData asset without decoding other tables in the same file. */
export async function readStudioTable(
  source: ByteSource,
  file: SerializedFile,
  name: string,
  signal?: AbortSignal,
): Promise<StudioTable> {
  signal?.throwIfAborted()
  assertOrigin(source, file.metadata)
  assertOrigin(source, file.data)
  if (file.formatVersion !== 17 || !file.hasTypeTree)
    throw new Error('Expected an embedded v17 Studio table')
  if (!name || name.length > 256) throw new Error('Invalid Studio table name')
  const expected = new TextEncoder().encode(name)
  const little = file.littleEndian
  const types = new Map<number, boolean>()
  let target: { pathId: bigint; range: Span; script: bigint } | undefined
  let scanned = 0
  for (const { classId, typeIndex, pathId } of file.objects.values()) {
    if (classId !== 114) continue
    let valid = types.get(typeIndex)
    if (valid === undefined) {
      const type = file.types[typeIndex]!
      assertOrigin(source, type.range)
      valid = matches(type, pathId)
      types.set(typeIndex, valid)
    }
    if (!valid) continue
    if (++scanned > 65536) throw new Error('Too many Studio tables')
    if (signal && scanned % 256 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const range = locateObject(file, pathId)
    if (range.offset % 4 || range.length < 32) throw new Error('Invalid Studio table header')
    const prefix = await source.read(
      range.offset,
      Math.min(range.length, 32 + expected.length),
      signal,
    )
    const view = new DataView(prefix.buffer, prefix.byteOffset, prefix.length)
    const size = view.getInt32(28, little)
    if (size < 0 || size > range.length - 32) throw new Error('Invalid Studio table name length')
    if (size !== expected.length || expected.some((b, i) => prefix[32 + i] !== b)) continue
    if (target) throw new Error('Ambiguous Studio table ' + name)
    if (
      view.getInt32(0, little) !== 0 ||
      view.getBigInt64(4, little) !== 0n ||
      view.getInt32(16, little) !== 0
    )
      throw new Error('Expected a standalone Studio table and local script')
    target = { pathId, range, script: view.getBigInt64(20, little) }
  }
  if (!target) throw new Error('Missing Studio table ' + name)
  const { script, range, pathId } = target
  if (
    file.objects.get(script)?.classId !== 115 ||
    (await readObjectLinks(source, file, script, signal)).name !== 'ExcelData'
  )
    throw new Error('Invalid Studio table script')
  if (range.length > 16 * 1024 * 1024) throw new Error('Oversized Studio table ' + name)
  const bytes = await source.read(range.offset, range.length, signal)
  signal?.throwIfAborted()
  assertOrigin(source, range)
  return { pathId, range, name, rows: decode(bytes, range, little, name) }
}
