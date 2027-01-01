import { assertOrigin, byteLength, span, type ByteSource, type Span } from '../io/source'
import { locateObject, type SerializedExternal, type SerializedFile } from './serialized'
import { objectLayout, type FieldLayout } from './objectLinksLayout'
import { knownLayout } from './knownLayout'

export interface ObjectPointer {
  readonly field: string
  readonly type: string
  readonly fileId: number
  readonly pathId: bigint
  readonly range: Span
  readonly kind: 'null' | 'local' | 'external' | 'missing'
  readonly target: Span | null
  readonly external: SerializedExternal | null
}

export interface ObjectStream {
  readonly field: string
  readonly path: string
  readonly offset: bigint
  readonly size: number
  readonly range: Span
}

export interface ObjectLinks {
  readonly pathId: bigint
  readonly range: Span
  readonly name: string | null
  /** Only the UTF-8 bytes, excluding the length and any alignment padding. */
  readonly nameRange: Span | null
  readonly pointers: readonly ObjectPointer[]
  readonly streams: readonly ObjectStream[]
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** Prefer embedded fields. Files without trees require an exact layout signature. */
export async function readObjectLinks(
  source: ByteSource,
  file: SerializedFile,
  pathId: bigint,
  signal?: AbortSignal,
  capture?:
    | ((field: string, layout: FieldLayout, bytes: DataView) => void)
    | { range(field: string, layout: FieldLayout, bytes: Span): void },
): Promise<ObjectLinks> {
  signal?.throwIfAborted()
  assertOrigin(source, file.metadata)
  assertOrigin(source, file.data)
  const range = locateObject(file, pathId)
  const object = file.objects.get(pathId)!
  const serialized = file.types[object.typeIndex]!
  assertOrigin(source, serialized.range)
  const nodes = file.hasTypeTree ? serialized.nodes : knownLayout(file, serialized)
  if (file.formatVersion !== 17 || !nodes)
    throw new Error('Expected an embedded or recognized v17 type tree for PathID ' + pathId)
  const root = objectLayout(nodes, serialized.range.offset, pathId)
  const little = file.littleEndian
  const end = range.offset + range.length
  let cursor = range.offset
  let pageStart = cursor
  let page = new Uint8Array()
  // Only an explicit field projection retains object data. Link scans can still
  // skip large arrays and stream control fields in small windows.
  if (typeof capture === 'function') {
    if (range.length > 8 * 1024 * 1024) throw new Error('Object field budget exceeded')
    page = await source.read(cursor, range.length, signal)
    if (page.length !== range.length) throw new Error('Incomplete object at PathID ' + pathId)
  }
  let name: string | null = null
  let nameRange: Span | null = null
  const pointers: ObjectPointer[] = []
  const streams: ObjectStream[] = []
  let work = 0
  let labels = 0
  function fail(field: string, reason: string, offset = cursor): never {
    throw new Error(
      'Object ' + pathId + ' at byte ' + offset + ' (' + (field || root.node.type) + '): ' + reason,
    )
  }
  function reserve(length: number, field: string) {
    if (length < 0 || length > end - cursor) fail(field, 'Invalid field length ' + length)
    const start = cursor
    cursor += length
    return start
  }
  function align(field: string) {
    reserve((4 - (cursor % 4)) % 4, field)
  }
  // Coalesce nearby control fields without staging an entire mesh or image.
  async function take(length: number, field: string) {
    const start = reserve(length, field)
    if (start + length > pageStart + page.length) {
      page = await source.read(start, Math.min(end - start, Math.max(2048, length)), signal)
      pageStart = start
    }
    return new DataView(page.buffer, page.byteOffset + start - pageStart, length)
  }
  async function count(field: string) {
    const size = (await take(4, field)).getInt32(0, little)
    if (size < 0) fail(field, 'Negative length', cursor - 4)
    return size
  }
  async function string(field: string) {
    const size = await count(field)
    labels += size
    if (size > 1024 * 1024 || labels > 16 * 1024 * 1024) fail(field, 'String budget exceeded')
    const start = cursor
    const bytes = await take(size, field)
    const range = span(source, start, size)
    align(field)
    try {
      return { text: utf8.decode(bytes), range }
    } catch {
      return fail(field, 'Invalid UTF-8', start)
    }
  }
  function record(start: number, field: string) {
    labels += field.length
    if (labels > 16 * 1024 * 1024 || pointers.length + streams.length >= 250000)
      fail(field, 'Link budget exceeded')
    return span(source, start, cursor - start)
  }
  async function visit(plan: FieldLayout, field: string): Promise<void> {
    signal?.throwIfAborted()
    if (++work > 1000000 || field.length > 8192) fail(field, 'Traversal budget exceeded')
    if (signal && work % 16384 === 0) {
      await new Promise<void>((resume) => setTimeout(resume, 0))
      signal.throwIfAborted()
    }
    const { node, children, stride, aligned } = plan
    const start = cursor
    if (!capture && stride !== null) {
      reserve(stride, field)
      return
    }
    if (node.type.startsWith('PPtr<')) {
      const bytes = await take(12, field)
      const fileId = bytes.getInt32(0, little)
      const id = bytes.getBigInt64(4, little)
      if (fileId < 0 || fileId > file.externals.length)
        fail(field, 'Invalid PPtr file index ' + fileId, start)
      const external = fileId && id !== 0n ? file.externals[fileId - 1]! : null
      const target = !fileId && id !== 0n && file.objects.has(id) ? locateObject(file, id) : null
      const kind = id === 0n ? 'null' : external ? 'external' : target ? 'local' : 'missing'
      pointers.push({
        field,
        type: node.type,
        fileId,
        pathId: id,
        range: record(start, field),
        kind,
        target,
        external,
      })
    } else if (node.type === 'StreamingInfo') {
      const bytes = await take(8, field)
      const offset = BigInt(bytes.getUint32(0, little))
      const size = bytes.getUint32(4, little)
      const path = await string(field + '.path')
      streams.push({ field, offset, size, path: path.text, range: record(start, field) })
    } else if (node.type === 'string') {
      if (node.level === 1 && node.name === 'm_Name') {
        if (nameRange) fail(field, 'Duplicate object name')
        const value = await string(field)
        name = value.text
        nameRange = value.range
      } else {
        // A TextAsset script may be binary data, even when stored as a string.
        reserve(await count(field), field)
        align(field)
      }
    } else if (node.type === 'Array' || node.type === 'TypelessData') {
      const n = await count(field)
      const element = children[1]!
      if (element.stride !== null && (!capture || !element.children.length)) {
        reserve(byteLength(n, element.stride), field)
      } else {
        if (n > 1000000 - work || n > end - cursor) fail(field, 'Invalid or excessive array size')
        for (let i = 0; i < n; i++) await visit(element, field + '[' + i + ']')
      }
    } else if (node.type === 'Hash128' && children.length) {
      // Unity serializes this fixed-size value as sixteen individually named
      // bytes. Keep brackets reserved for actual array paths in projections.
      if (
        node.byteSize !== 16 ||
        children.length !== 16 ||
        children.some(
          ({ node: byte, children, aligned }, i) =>
            byte.name !== 'bytes[' + i + ']' ||
            byte.type !== 'UInt8' ||
            byte.byteSize !== 1 ||
            children.length !== 0 ||
            aligned,
        )
      )
        fail(field, 'Invalid Hash128 layout')
      reserve(16, field)
    } else if (!children.length) {
      reserve(node.byteSize, field)
    } else {
      // Shader defaults are four individually named floats, not a counted
      // array. Only this complete, non-aliasing layout may use indexed names.
      const defaults = capture && object.classId === 48 && node.type === 'SerializedProperty'
      if (defaults) {
        const values = children.filter((c) => c.node.name.startsWith('m_DefValue['))
        if (children.some((c) => c.node.name === 'm_DefValue'))
          fail(field, 'Conflicting shader defaults')
        if (values.length !== 4) fail(field, 'Incomplete shader defaults')
        if (
          values.some(
            (c, i) =>
              c.node.name !== 'm_DefValue[' + i + ']' || c.node.type !== 'float' || c.stride !== 4,
          )
        )
          fail(field, 'Invalid field name or shader default type')
      }
      for (const child of children) {
        if (
          capture &&
          /[.\[\]]/.test(child.node.name) &&
          !(defaults && child.node.name.startsWith('m_DefValue['))
        )
          fail(field, 'Invalid field name')
        const label =
          child.node.type === 'Array'
            ? field
            : field
              ? field + '.' + child.node.name
              : child.node.name
        await visit(child, label)
      }
    }
    if (
      capture &&
      (!children.length ||
        node.type === 'string' ||
        node.type === 'Array' ||
        node.type === 'TypelessData')
    ) {
      if (typeof capture === 'function')
        capture(
          field,
          plan,
          new DataView(page.buffer, page.byteOffset + start - pageStart, cursor - start),
        )
      else capture.range(field, plan, span(source, start, cursor - start))
    }
    if (aligned) align(field)
  }
  await visit(root, '')
  if (cursor !== end) fail('', 'Unexpected trailing object data')
  signal?.throwIfAborted()
  assertOrigin(source, range)
  return { pathId, range, name, nameRange, pointers, streams }
}
