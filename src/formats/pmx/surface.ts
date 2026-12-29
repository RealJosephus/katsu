import type { PmxReader, PmxText } from './reader'

export interface PmxMaterial {
  readonly offset: number
  readonly length: number
  readonly name: PmxText
  readonly nameEn: PmxText
  readonly diffuseOffset: number
  readonly diffuse: readonly number[]
  readonly specular: readonly number[]
  readonly shininess: number
  readonly ambient: readonly number[]
  readonly flags: number
  readonly edgeColor: readonly number[]
  readonly edgeSize: number
  readonly textureIndex: number
  readonly sphereTextureIndex: number
  readonly sphereMode: number
  readonly sharedToon: boolean
  readonly toonIndex: number
  readonly memo: PmxText
  readonly firstIndex: number
  readonly indexCount: number
}

interface SdefParameters {
  readonly c: Float32Array
  readonly r0: Float32Array
  readonly r1: Float32Array
}

export interface PmxSurface {
  readonly offset: number
  readonly length: number
  readonly name: PmxText
  readonly nameEn: PmxText
  readonly comment: PmxText
  readonly commentEn: PmxText
  readonly vertexCount: number
  readonly vertexOffsets: Uint32Array
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly uv: Float32Array
  readonly extraUV: readonly Float32Array[]
  readonly deforms: Uint8Array
  readonly joints: Int32Array
  readonly weights: Float32Array
  /** One xyz triple per vertex in each array. Only SDEF rows are defined. */
  readonly sdef: SdefParameters | null
  readonly edgeScale: Float32Array
  /** Start of the index payload, after its count. */
  readonly indicesOffset: number
  readonly indices: Uint16Array | Uint32Array
  readonly textures: readonly PmxText[]
  readonly materials: readonly PmxMaterial[]
}

function readMaterial(r: PmxReader, firstIndex: number, remaining: number): PmxMaterial {
  const offset = r.offset
  const name = r.text()
  const nameEn = r.text()
  const diffuseOffset = r.offset
  const diffuse = r.vec(4)
  const specular = r.vec(3)
  const shininess = r.f32()
  const ambient = r.vec(3)
  const flags = r.u8()
  const edgeColor = r.vec(4)
  const edgeSize = r.f32()
  const textureIndex = r.index('texture')
  const sphereTextureIndex = r.index('texture')
  const sphereMode = r.u8()
  r.check(sphereMode <= 3, 'Invalid sphere mode')
  const toon = r.u8()
  r.check(toon <= 1, 'Invalid shared toon flag')
  const sharedToon = toon === 1
  const toonIndex = sharedToon ? r.u8() : r.index('texture')
  if (sharedToon) r.check(toonIndex <= 9, 'Invalid shared toon index')
  const memo = r.text()
  const indexCount = r.i32()
  r.check(
    indexCount >= 0 && indexCount % 3 === 0 && indexCount <= remaining,
    'Invalid material index range',
  )
  return {
    offset,
    length: r.offset - offset,
    name,
    nameEn,
    diffuseOffset,
    diffuse,
    specular,
    shininess,
    ambient,
    flags,
    edgeColor,
    edgeSize,
    textureIndex,
    sphereTextureIndex,
    sphereMode,
    sharedToon,
    toonIndex,
    memo,
    firstIndex,
    indexCount,
  }
}

function readFloats(r: PmxReader, out: Float32Array, row: number, size: number) {
  const start = row * size
  for (let i = 0; i < size; i++) out[start + i] = r.f32()
}

function readVertices(r: PmxReader) {
  // Even the shortest record has eight floats, a deformation tag, a bone and an edge scale.
  const vertexCount = r.count('vertex', 37 + 16 * r.extraUV + r.widths.bone)
  const vertexOffsets = new Uint32Array(vertexCount)
  const positions = new Float32Array(vertexCount * 3)
  const normals = new Float32Array(vertexCount * 3)
  const uv = new Float32Array(vertexCount * 2)
  const extraUV = Array.from({ length: r.extraUV }, () => new Float32Array(vertexCount * 4))
  const deforms = new Uint8Array(vertexCount)
  const joints = new Int32Array(vertexCount * 4).fill(-1)
  const weights = new Float32Array(vertexCount * 4)
  const edgeScale = new Float32Array(vertexCount)
  let sdef: SdefParameters | null = null
  for (let i = 0; i < vertexCount; i++) {
    vertexOffsets[i] = r.offset
    readFloats(r, positions, i, 3)
    readFloats(r, normals, i, 3)
    readFloats(r, uv, i, 2)
    for (const channel of extraUV) readFloats(r, channel, i, 4)
    const mode = r.u8()
    deforms[i] = mode
    const slot = i * 4
    if (mode === 0) {
      joints[slot] = r.index('bone')
      weights[slot] = 1
    } else if (mode === 1 || mode === 3) {
      joints[slot] = r.index('bone')
      joints[slot + 1] = r.index('bone')
      const first = r.f32()
      weights[slot] = first
      weights[slot + 1] = 1 - first
      if (mode === 3) {
        sdef ??= {
          c: new Float32Array(vertexCount * 3),
          r0: new Float32Array(vertexCount * 3),
          r1: new Float32Array(vertexCount * 3),
        }
        readFloats(r, sdef.c, i, 3)
        readFloats(r, sdef.r0, i, 3)
        readFloats(r, sdef.r1, i, 3)
      }
    } else if (mode === 2 || mode === 4) {
      r.check(mode === 2 || r.version === '2.1', 'QDEF requires PMX 2.1')
      for (let j = 0; j < 4; j++) joints[slot + j] = r.index('bone')
      readFloats(r, weights, i, 4)
    } else {
      r.fail('Invalid deformation type ' + mode)
    }
    edgeScale[i] = r.f32()
  }
  return {
    vertexCount,
    vertexOffsets,
    positions,
    normals,
    uv,
    extraUV,
    deforms,
    joints,
    weights,
    sdef,
    edgeScale,
  }
}

/** Read in PMX coordinates and winding order. Bone references resolve after the bone table. */
export function readSurface(r: PmxReader): PmxSurface {
  const offset = r.offset
  const name = r.text()
  const nameEn = r.text()
  const comment = r.text()
  const commentEn = r.text()
  const vertices = readVertices(r)
  const count = r.count('face index', r.widths.vertex, 12_000_000)
  r.check(count % 3 === 0, 'Expected triangle indices')
  const indicesOffset = r.offset
  const indices = r.widths.vertex === 4 ? new Uint32Array(count) : new Uint16Array(count)
  for (let i = 0; i < count; i++) {
    const index = r.index('vertex')
    if (index >= vertices.vertexCount) r.fail('Vertex index out of range ' + index)
    indices[i] = index
  }
  const textureCount = r.count('texture', 4, 65_536)
  const textures = Array.from({ length: textureCount }, () => r.text())
  const materialCount = r.count('material', 84 + 2 * r.widths.texture, 65_536)
  const materials: PmxMaterial[] = []
  let firstIndex = 0
  for (let i = 0; i < materialCount; i++) {
    const material = readMaterial(r, firstIndex, count - firstIndex)
    materials.push(material)
    firstIndex += material.indexCount
  }
  r.check(firstIndex === count, 'Materials do not cover all triangle indices')
  return {
    offset,
    length: r.offset - offset,
    name,
    nameEn,
    comment,
    commentEn,
    ...vertices,
    indicesOffset,
    indices,
    textures,
    materials,
  }
}
