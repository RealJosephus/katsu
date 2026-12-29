import { packGlb, type RecordValue } from '../../../src/formats/glb'
import { fixture } from './fixture'

/** Two triangles with a shared hinge and a single node-level folding target. */
export function kite(legacy = false) {
  const avatar = fixture(legacy)
  const { root, nodes, id, extra } = avatar
  const views: RecordValue[] = []
  const accessors: RecordValue[] = []
  const binary = new Uint8Array(512)
  let length = 0
  function append(
    values: Uint8Array | Float32Array,
    type: string,
    count: number,
    fields: RecordValue = {},
  ) {
    const bufferView = views.length
    views.push({ buffer: 0, byteLength: values.byteLength, byteOffset: length })
    binary.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), length)
    length = Math.ceil((length + values.byteLength) / 4) * 4
    const index = accessors.length
    accessors.push({
      bufferView,
      type,
      count,
      componentType: values instanceof Float32Array ? 5126 : 5121,
      ...fields,
    })
    return index
  }
  const positions = append(Float32Array.of(0, 1, 0, -1, 0, 0, 0, -1, 0, 1, 0, 0), 'VEC3', 4, {
    min: [-1, -1, 0],
    max: [1, 1, 0],
  })
  const normals = append(Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1), 'VEC3', 4)
  const joints = append(Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0), 'VEC4', 4)
  const weights = append(
    Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0),
    'VEC4',
    4,
    { normalized: true },
  )
  const delta = append(Float32Array.of(0, 0, 0, 0.5, 0, 1, 0, 0, 0, -0.5, 0, 1), 'VEC3', 4, {
    min: [-0.5, 0, 0],
    max: [0.5, 0, 1],
  })
  const bind = append(
    Float32Array.of(
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      -1,
      0,
      1,
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      -1.2,
      0,
      1,
    ),
    'MAT4',
    2,
  )
  const primitives: RecordValue[] = [
    [0, 1, 2],
    [0, 2, 3],
  ].map((list, i) => ({
    indices: append(new Uint8Array(list), 'SCALAR', 3),
    attributes: { POSITION: positions, NORMAL: normals, JOINTS_0: joints, WEIGHTS_0: weights },
    material: i,
    targets: [{ POSITION: delta }],
  }))
  const mesh = { name: 'Kite', weights: [0.25], extras: { targetNames: ['Fold'] }, primitives }
  const skin: RecordValue = {
    joints: [id('hips'), id('spine')],
    skeleton: id('hips'),
    inverseBindMatrices: bind,
  }
  const node = nodes[extra]!
  delete node.translation
  Object.assign(node, { mesh: 0, skin: 0, weights: [0.5] })
  Object.assign(root, {
    buffers: [{ byteLength: length }],
    bufferViews: views,
    accessors,
    meshes: [mesh],
    skins: [skin],
    materials: [{ name: 'West' }, { name: 'East' }],
  })
  return {
    ...avatar,
    views,
    accessors,
    mesh,
    skin,
    node,
    binary,
    primitives,
    bytes: () => packGlb(JSON.stringify(root), binary.subarray(0, length)),
  }
}
