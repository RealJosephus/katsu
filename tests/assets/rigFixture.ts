// A v17 file with two renderers sharing their mount and two transforms.
// Each mesh and material exposes only a name for pointer resolution.
export const parent = 9007199254740993n
export const child = -9007199254740995n
export const renderer = 901n
export const second = 902n

type Field = [type: string, name: string, size: number, children?: Field[], align?: boolean]

function ptr(type: string, name: string): Field {
  return [
    'PPtr<' + type + '>',
    name,
    12,
    [
      ['int', 'm_FileID', 4],
      ['SInt64', 'm_PathID', 8],
    ],
  ]
}

function vector(name: string, element: Field): Field {
  return ['vector', name, -1, [['Array', 'Array', -1, [['int', 'size', 4], element]]]]
}

function tuple(name: string, components: string): Field {
  return [
    components.length === 4 ? 'Quaternionf' : 'Vector3f',
    name,
    components.length * 4,
    Array.from(components, (axis) => ['float', axis, 4]),
  ]
}

const label: Field = [
  'string',
  'm_Name',
  -1,
  [
    [
      'Array',
      'Array',
      -1,
      [
        ['int', 'size', 4],
        ['char', 'data', 1],
      ],
      true,
    ],
  ],
]

export function rigFixture(little = true, bounds = false, shadows = false) {
  const b = Buffer.alloc(8192)
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let pos = 20
  function raw(s: string) {
    pos += b.write(s, pos)
  }
  function word(value: number) {
    view.setInt32(pos, value, little)
    pos += 4
  }
  function wide(value: bigint) {
    view.setBigInt64(pos, value, little)
    pos += 8
  }
  function floats(...values: number[]) {
    for (const v of values) {
      view.setFloat32(pos, v, little)
      pos += 4
    }
  }
  function align(size: number) {
    pos = Math.ceil(pos / size) * size
  }
  function string(s: string) {
    word(Buffer.byteLength(s))
    raw(s)
    align(4)
  }
  function link(id: bigint) {
    word(0)
    wide(id)
  }
  function array(...ids: bigint[]) {
    word(ids.length)
    ids.forEach(link)
  }
  function type(id: number, name: string, children: Field[]) {
    word(id)
    pos++
    view.setInt16(pos, -1, little)
    pos += 18
    const header = pos
    pos += 8
    let strings = '',
      count = 0
    function field(level: number, [type, name, size, children = [], align = false]: Field) {
      view.setInt16(pos, 1, little)
      pos += 2
      b[pos++] = level
      b[pos++] = Number(type === 'Array')
      word(strings.length)
      strings += type + '\0'
      word(strings.length)
      strings += name + '\0'
      word(size)
      word(count++)
      word(align ? 0x4000 : 0)
      for (const entry of children) field(level + 1, entry)
    }
    field(0, [name, 'Base', -1, children])
    view.setInt32(header, count, little)
    view.setInt32(header + 4, strings.length, little)
    raw(strings)
  }
  raw('5.6.2f1\0')
  word(19)
  b[pos++] = 1
  word(5)
  type(1, 'GameObject', [
    vector('m_Component', ['ComponentPair', 'data', 12, [ptr('Component', 'component')]]),
    label,
  ])
  // Use a different field order to catch fixed offsets.
  type(4, 'Transform', [
    ptr('GameObject', 'm_GameObject'),
    tuple('m_LocalPosition', 'xyz'),
    tuple('m_LocalScale', 'xyz'),
    tuple('m_LocalRotation', 'xyzw'),
    vector('m_Children', ptr('Transform', 'data')),
    ptr('Transform', 'm_Father'),
  ])
  const boundsFields: Field[] = [
    ['bool', 'm_UpdateWhenOffscreen', 1, [], true],
    ['AABB', 'm_AABB', 24, [tuple('m_Center', 'xyz'), tuple('m_Extent', 'xyz')]],
    ['bool', 'm_DirtyAABB', 1, [], true],
  ]
  const flags: Field[] = shadows
    ? [
        ['bool', 'm_Enabled', 1],
        ['UInt8', 'm_CastShadows', 1],
        ['UInt8', 'm_ReceiveShadows', 1, [], true],
      ]
    : [['bool', 'm_Enabled', 1, [], true]]
  type(137, 'SkinnedMeshRenderer', [
    ...flags,
    ptr('GameObject', 'm_GameObject'),
    ptr('Mesh', 'm_Mesh'),
    vector('m_Bones', ptr('Transform', 'data')),
    vector('m_Materials', ptr('Material', 'data')),
    vector('m_BlendShapeWeights', ['float', 'data', 4]),
    ptr('Transform', 'm_RootBone'),
    ...(bounds ? boundsFields : []),
  ])
  type(43, 'Mesh', [label])
  type(21, 'Material', [label])
  word(9)
  align(4)
  let table = pos
  pos += 9 * 20
  word(0)
  word(0)
  pos++
  view.setUint32(0, pos - 20)
  align(16)
  const body = pos
  view.setUint32(8, 17)
  view.setUint32(12, body)
  b[16] = little ? 0 : 1
  function object(type: number, id: bigint, write: () => void) {
    align(8)
    const start = pos
    write()
    view.setBigInt64(table, id, little)
    view.setUint32(table + 8, start - body, little)
    view.setUint32(table + 12, pos - start, little)
    view.setInt32(table + 16, type, little)
    table += 20
    return start
  }
  const go = object(0, 1n, () => {
    array(renderer, parent, second)
    string('Joint \u2605')
  })
  object(0, 2n, () => {
    array(child)
    string('Joint \u2605')
  })
  const root = object(1, parent, () => {
    link(1n)
    floats(4, 1, -1, 2, 3, -4, 0, 0, 0, 1)
    array(child)
    link(0n)
  })
  const joint = object(1, child, () => {
    link(2n)
    floats(1, 2, -1, 1, 0.5, 2, 0, 0, 1, 0)
    array()
    link(parent)
  })
  let box = 0
  const skin = object(2, renderer, () => {
    b[pos++] = 1
    align(4)
    link(1n)
    link(43n)
    array(child, 0n, parent, child)
    array(21n, 0n)
    word(2)
    floats(-8, 152)
    link(parent)
    if (bounds) {
      box = pos
      word(0)
      b[box] = 1
      floats(-1, 0, 3.5, 0, 1, 2)
      word(0)
    }
  })
  object(2, second, () => {
    b[pos++] = 1
    align(4)
    link(1n)
    link(44n)
    array(parent, child)
    array(21n)
    word(0)
    link(0n)
    if (bounds) {
      word(0)
      // Write explicit payloads so the host cannot canonicalize the NaNs.
      for (let i = 0; i < 6; i++) word(0xffc00000 + i)
      b[pos++] = 1
      align(4)
    }
  })
  object(3, 43n, () => string('First'))
  object(3, 44n, () => string('Second'))
  object(4, 21n, () => string('Mat'))
  view.setUint32(4, pos)
  return { bytes: b.subarray(0, pos), go, root, joint, skin, box }
}
