import type { TypeTreeNode } from './serialized'

export type WireField = Pick<
  TypeTreeNode,
  'level' | 'type' | 'name' | 'byteSize' | 'metaFlags' | 'flags'
>

export interface FieldLayout {
  readonly node: WireField
  readonly children: readonly FieldLayout[]
  readonly aligned: boolean
  /** Defined only for skippable, constant-stride regions with no links. */
  readonly stride: number | null
}

const sizes = new Map<string, number>()
for (const name of ['SInt8', 'UInt8', 'char', 'bool']) sizes.set(name, 1)
for (const name of ['SInt16', 'UInt16', 'short', 'unsigned short']) sizes.set(name, 2)
for (const name of ['int', 'unsigned int', 'SInt32', 'UInt32', 'float', 'Type*']) sizes.set(name, 4)
for (const name of ['SInt64', 'UInt64', 'long long', 'unsigned long long', 'double'])
  sizes.set(name, 8)

/** Validate the special wire types before skipping any bytes of the object. */
export function objectLayout(nodes: readonly WireField[], offset: number, pathId: bigint) {
  let index = 0
  function fail(at: number, message: string): never {
    throw new Error(
      'Serialized type at byte ' +
        offset +
        ', node ' +
        at +
        ' for PathID ' +
        pathId +
        ': ' +
        message,
    )
  }
  function field(level: number): FieldLayout {
    const at = index
    const node = nodes[index++]
    if (!node || node.level !== level || level > 96)
      fail(at, 'Invalid or excessive type tree depth')
    const { type, byteSize } = node
    if (byteSize < -1) fail(at, 'Invalid field size for ' + type)
    const children: FieldLayout[] = []
    while (index < nodes.length && nodes[index]!.level > level) children.push(field(level + 1))
    const aligned = !!(node.metaFlags & 0x4000)
    const array = type === 'Array' || type === 'TypelessData'
    if (node.flags !== Number(array)) fail(at, 'Unsupported flags for ' + type)
    function requireChild(i: number, name: string, expected: string) {
      const row = children[i]
      if (!row || row.node.name !== name || row.node.type !== expected)
        fail(at, 'Expected ' + expected + ' ' + name + ' in ' + type)
      return row
    }
    const primitive = sizes.get(type)
    let stride: number | null = null
    if (primitive !== undefined) {
      if (children.length || byteSize !== primitive) fail(at, 'Invalid ' + type + ' layout')
      stride = primitive
    } else if (type.startsWith('PPtr<')) {
      if (
        !type.endsWith('>') ||
        type.length <= 6 ||
        children.length !== 2 ||
        byteSize !== 12 ||
        requireChild(0, 'm_FileID', 'int').aligned ||
        requireChild(1, 'm_PathID', 'SInt64').aligned
      )
        fail(at, 'Unsupported PPtr layout')
    } else if (type === 'StreamingInfo') {
      if (
        children.length !== 3 ||
        byteSize !== -1 ||
        requireChild(0, 'offset', 'unsigned int').aligned ||
        requireChild(1, 'size', 'unsigned int').aligned
      )
        fail(at, 'Unsupported StreamingInfo layout')
      requireChild(2, 'path', 'string')
    } else if (array) {
      if (
        byteSize !== -1 ||
        children.length !== 2 ||
        requireChild(0, 'size', 'int').aligned ||
        children[1]!.node.name !== 'data' ||
        children[1]!.aligned ||
        (type === 'Array' && node.name !== 'Array')
      )
        fail(at, 'Unsupported ' + type + ' layout')
      if (type === 'TypelessData') requireChild(1, 'data', 'UInt8')
    } else if (type === 'string') {
      const data = requireChild(0, 'Array', 'Array')
      if (
        children.length !== 1 ||
        byteSize !== -1 ||
        !data.aligned ||
        data.children[1]!.node.type !== 'char' ||
        data.children[1]!.stride !== 1
      )
        fail(at, 'Unsupported string layout')
    } else {
      if (!children.length) fail(at, 'Unsupported leaf ' + type)
      // Declared class sizes exclude per-field alignment padding.
      if (
        byteSize >= 0 &&
        (children.some((c) => c.node.byteSize < 0) ||
          children.reduce((n, c) => n + c.node.byteSize, 0) !== byteSize)
      )
        fail(at, 'Inconsistent fixed size for ' + type)
      if (children.every((c) => c.stride !== null)) {
        stride = children.reduce((n, c) => n + c.stride!, 0)
      }
    }
    return { node, children, aligned, stride: aligned ? null : stride }
  }
  if (nodes.length > 65536) fail(0, 'Too many fields in one type')
  const root = field(0)
  if (index !== nodes.length) fail(index, 'Multiple root nodes')
  return root
}
