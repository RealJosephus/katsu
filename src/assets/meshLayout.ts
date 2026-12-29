import type { SerializedType, TypeTreeNode } from './serialized'

type Field = Omit<TypeTreeNode, 'index'>

// The dimensions here are the type tree's nominal sizes. Alignment is
// applied on the wire, e.g. a 10-byte MeshBlendShape occupies 12 bytes.
export function meshLayout(): readonly Field[] {
  const fields: Field[] = []
  let level = 0

  function node(
    type: string,
    name: string,
    byteSize: number,
    children?: () => void,
    align = false,
    version = 1,
  ) {
    fields.push({
      level,
      type,
      name,
      byteSize,
      version,
      metaFlags: align ? 0x4000 : 0,
      flags: Number(type === 'Array' || type === 'TypelessData'),
    })
    if (children) {
      level++
      children()
      level--
    }
  }

  const uint = (name: string) => node('unsigned int', name, 4)
  const int = (name: string) => node('int', name, 4)
  const float = (name: string) => node('float', name, 4)
  const bool = (name: string, align = false) => node('bool', name, 1, undefined, align)
  function array(data: () => void, align = false) {
    node(
      'Array',
      'Array',
      -1,
      () => {
        int('size')
        data()
      },
      align,
    )
  }
  function vector(name: string, data: () => void, align = false) {
    node('vector', name, -1, () => array(data, align))
  }
  function string(name: string) {
    node('string', name, -1, () => array(() => node('char', 'data', 1), true))
  }
  const bytes = (name: string) => vector(name, () => node('UInt8', 'data', 1), true)
  const xyz = (name: string) => node('Vector3f', name, 12, () => ['x', 'y', 'z'].forEach(float))
  function bounds(name: string) {
    node('AABB', name, 24, () => {
      xyz('m_Center')
      xyz('m_Extent')
    })
  }
  node(
    'Mesh',
    'Base',
    -1,
    () => {
      string('m_Name')
      vector('m_SubMeshes', () =>
        node(
          'SubMesh',
          'data',
          44,
          () => {
            uint('firstByte')
            uint('indexCount')
            int('topology')
            uint('firstVertex')
            uint('vertexCount')
            bounds('localAABB')
          },
          false,
          2,
        ),
      )
      node('BlendShapeData', 'm_Shapes', -1, () => {
        vector('vertices', () =>
          node('BlendShapeVertex', 'data', 40, () => {
            xyz('vertex')
            xyz('normal')
            xyz('tangent')
            uint('index')
          }),
        )
        vector('shapes', () =>
          node('MeshBlendShape', 'data', 10, () => {
            uint('firstVertex')
            uint('vertexCount')
            bool('hasNormals')
            bool('hasTangents', true)
          }),
        )
        vector('channels', () =>
          node('MeshBlendShapeChannel', 'data', -1, () => {
            string('name')
            uint('nameHash')
            int('frameIndex')
            int('frameCount')
          }),
        )
        vector('fullWeights', () => float('data'))
      })
      vector('m_BindPose', () =>
        node('Matrix4x4f', 'data', 64, () => {
          for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) float('e' + row + col)
        }),
      )
      vector('m_BoneNameHashes', () => uint('data'))
      uint('m_RootBoneNameHash')
      node('UInt8', 'm_MeshCompression', 1)
      bool('m_IsReadable')
      bool('m_KeepVertices')
      bool('m_KeepIndices', true)
      bytes('m_IndexBuffer')
      vector('m_Skin', () =>
        node('BoneInfluence', 'data', 32, () => {
          for (let i = 0; i < 4; i++) float('weight[' + i + ']')
          for (let i = 0; i < 4; i++) int('boneIndex[' + i + ']')
        }),
      )
      node(
        'VertexData',
        'm_VertexData',
        -1,
        () => {
          int('m_CurrentChannels')
          uint('m_VertexCount')
          vector('m_Channels', () =>
            node('ChannelInfo', 'data', 4, () => {
              for (const field of ['stream', 'offset', 'format', 'dimension'])
                node('UInt8', field, 1)
            }),
          )
          node(
            'TypelessData',
            'm_DataSize',
            -1,
            () => {
              int('size')
              node('UInt8', 'data', 1)
            },
            true,
          )
        },
        true,
      )
      node('CompressedMesh', 'm_CompressedMesh', -1, () => {
        for (const [field, ranged] of packedFields) {
          node('PackedBitVector', field, -1, () => {
            uint('m_NumItems')
            if (ranged) {
              float('m_Range')
              float('m_Start')
            }
            bytes('m_Data')
            node('UInt8', 'm_BitSize', 1, undefined, true)
          })
        }
        uint('m_UVInfo')
      })
      bounds('m_LocalAABB')
      int('m_MeshUsageFlags')
      bytes('m_BakedConvexCollisionMesh')
      bytes('m_BakedTriangleCollisionMesh')
    },
    false,
    8,
  )
  return fields
}

export const packedFields = [
  ['m_Vertices', true],
  ['m_UV', true],
  ['m_Normals', true],
  ['m_Tangents', true],
  ['m_Weights', false],
  ['m_NormalSigns', false],
  ['m_TangentSigns', false],
  ['m_FloatColors', true],
  ['m_BoneIndices', false],
  ['m_Triangles', false],
] as const

const expected = meshLayout()

export function checkMeshLayout(type: SerializedType) {
  const nodes = type.nodes
  if (!nodes || type.stripped || type.classId !== 43)
    throw new Error('Expected an embedded Mesh type tree')
  for (const [i, field] of expected.entries()) {
    const node = nodes[i]
    if (
      !node ||
      node.level !== field.level ||
      node.type !== field.type ||
      node.name !== field.name ||
      node.version !== field.version ||
      node.flags !== field.flags ||
      node.byteSize !== field.byteSize ||
      (node.metaFlags & 0x4000) !== field.metaFlags
    )
      throw new Error(
        'Unsupported Mesh layout at node ' + i + ', expected ' + field.type + ' ' + field.name,
      )
  }
  if (nodes.length !== expected.length) throw new Error('Unsupported trailing Mesh fields')
}
