import { assertOrigin, maxWindow, type ByteSource, type Span } from '../io/source'
import { locateObject, type SerializedFile } from './serialized'
import { checkMeshLayout, packedFields } from './meshLayout'
import { checkpoint, MeshReader } from './meshReader'

export interface MeshBounds {
  readonly center: readonly [number, number, number]
  readonly extent: readonly [number, number, number]
}

export interface Submesh {
  readonly firstIndex: number
  readonly indexCount: number
  readonly topology: number
  readonly firstVertex: number
  readonly vertexCount: number
  readonly bounds: MeshBounds
}

export interface MeshChannel {
  readonly stream: number
  readonly offset: number
  readonly format: number
  readonly dimension: number
}

export interface BlendShapeFrame {
  /** Offset into the sparse delta arrays, in vertices. */
  readonly firstVertex: number
  readonly vertexCount: number
  readonly hasNormals: boolean
  readonly hasTangents: boolean
}

export interface BlendShapeChannel {
  readonly name: string
  readonly nameHash: number
  readonly frameIndex: number
  readonly frameCount: number
}

export interface BlendShapes {
  readonly channels: readonly BlendShapeChannel[]
  readonly frames: readonly BlendShapeFrame[]
  readonly fullWeights: Float32Array
  /** Original vertex numbers, followed by parallel xyz deltas in source space. */
  readonly indices: Uint32Array
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly tangents: Float32Array
}

export interface UnityMesh {
  readonly range: Span
  readonly pathId: bigint
  readonly name: string
  readonly bounds: MeshBounds
  readonly vertexCount: number
  readonly currentChannels: number
  readonly channels: readonly MeshChannel[]
  readonly positions: Float32Array
  readonly normals: Float32Array
  /** xyzw, with the original handedness in w. */
  readonly tangents: Float32Array
  /** RGBA8 and four independent pairs of texture coordinates. */
  readonly colors: Uint8Array | null
  readonly uv: readonly (Float32Array | null)[]
  readonly indices: Uint16Array
  readonly submeshes: readonly Submesh[]
  /** Four signed weights and signed bone indices per skinned vertex. */
  readonly weights: Float32Array
  readonly joints: Int32Array
  /** One column-major matrix per bone, specific to this mesh. */
  readonly inverseBind: Float32Array
  readonly boneNameHashes: Uint32Array
  readonly rootBoneNameHash: number
  readonly blendShapes: BlendShapes
}

// A frame or submesh can appear in a different order than its payload.
// Validate a separate ordering so the original slot numbers stay intact.
function coverage(r: MeshReader, ranges: [number, number][], label: string) {
  let end = 0
  for (const [first, count] of ranges.sort((a, b) => a[0] - b[0])) {
    if (count === 0) continue
    if (first !== end) r.fail('Invalid ' + label + ' range')
    end += count
  }
  if (ranges.some(([first]) => first > end)) r.fail('Invalid empty ' + label + ' range')
  return end
}

function submeshTable(r: MeshReader) {
  const submeshes: Submesh[] = []
  const count = r.count('submesh', 44)
  for (let i = 0; i < count; i++) {
    const firstIndex = r.uint() / 2
    const indexCount = r.uint()
    const topology = r.int()
    const firstVertex = r.uint()
    const vertexCount = r.uint()
    const bounds = r.bounds()
    if (topology !== 0) r.fail('Unsupported topology ' + topology + ' in submesh ' + i)
    if (!Number.isInteger(firstIndex) || indexCount % 3)
      r.fail('Invalid triangle range in submesh ' + i)
    submeshes.push({ firstIndex, indexCount, topology, firstVertex, vertexCount, bounds })
  }
  const indexCount = coverage(
    r,
    submeshes.map((s) => [s.firstIndex, s.indexCount]),
    'triangle',
  )
  return { submeshes, indexCount }
}

function shapeTable(r: MeshReader) {
  const vertices = r.table('blend shape vertex', 40, 1000000)
  const frameCount = r.count('blend shape frame', 12)
  const frames: BlendShapeFrame[] = []
  for (let i = 0; i < frameCount; i++) {
    const firstVertex = r.uint()
    const vertexCount = r.uint()
    const hasNormals = r.bool()
    const hasTangents = r.bool()
    r.align()
    // Empty frames may point to the end of the entire sparse table.
    if (firstVertex + vertexCount > vertices.count) r.fail('Invalid sparse range in frame ' + i)
    frames.push({ firstVertex, vertexCount, hasNormals, hasTangents })
  }
  if (
    coverage(
      r,
      frames.map((f) => [f.firstVertex, f.vertexCount]),
      'sparse',
    ) !== vertices.count
  )
    r.fail('Unassigned blend shape vertices')
  const count = r.count('blend shape channel', 16)
  const channels: BlendShapeChannel[] = []
  for (let i = 0; i < count; i++) {
    const name = r.string()
    const nameHash = r.uint()
    const frameIndex = r.int()
    const n = r.int()
    if (frameIndex < 0 || n < 1 || frameIndex + n > frames.length)
      r.fail('Invalid frame range in channel ' + i)
    channels.push({ name, nameHash, frameIndex, frameCount: n })
  }
  if (
    coverage(
      r,
      channels.map((c) => [c.frameIndex, c.frameCount]),
      'frame',
    ) !== frames.length ||
    r.count('full weight', 4) !== frames.length
  )
    r.fail('Inconsistent blend shape frame count')
  const fullWeights = new Float32Array(frameCount)
  for (let i = 0; i < frameCount; i++) fullWeights[i] = r.float()
  return { vertices, frames, channels, fullWeights }
}

async function readShapes(
  r: MeshReader,
  shapes: ReturnType<typeof shapeTable>,
  vertexCount: number,
  signal?: AbortSignal,
): Promise<BlendShapes> {
  const { vertices, frames, channels, fullWeights } = shapes
  const indices = new Uint32Array(vertices.count)
  const positions = new Float32Array(vertices.count * 3)
  const normals = new Float32Array(positions.length)
  const tangents = new Float32Array(positions.length)
  for (const frame of frames) {
    let previous = -1
    for (let i = frame.firstVertex; i < frame.firstVertex + frame.vertexCount; i++) {
      if (signal && i && i % 16384 === 0) await checkpoint(signal)
      const at = vertices.offset + i * 40
      const id = r.uint(at + 36)
      if (id >= vertexCount || id <= previous) r.fail('Invalid sparse vertex index ' + id, at + 36)
      indices[i] = previous = id
      for (let j = 0; j < 3; j++) {
        positions[i * 3 + j] = r.float(at + j * 4)
        normals[i * 3 + j] = r.float(at + j * 4 + 12)
        tangents[i * 3 + j] = r.float(at + j * 4 + 24)
      }
    }
  }
  return { channels, frames, fullWeights, indices, positions, normals, tangents }
}

function vertexTable(r: MeshReader) {
  const currentChannels = r.int()
  if (currentChannels < 0 || currentChannels > 255) r.fail('Invalid current channel mask')
  const vertexCount = r.uint()
  if (!vertexCount || vertexCount > 65536) r.fail('Unsupported vertex count ' + vertexCount)
  if (r.count('vertex channel', 4, 8) !== 8) r.fail('Expected eight vertex channel slots')
  const channels: MeshChannel[] = []
  const strides = [0, 0]
  const dimensions = [3, 3, 4, 2, 2, 2, 2, 4]
  let attributes: number | undefined
  // Some files have additional UV channels beyond m_CurrentChannels.
  // Compute the layout from all physically present channel descriptors.
  for (let i = 0; i < 8; i++) {
    const stream = r.byte()
    const offset = r.byte()
    const format = r.byte()
    const dimension = r.byte()
    channels.push({ stream, offset, format, dimension })
    if (!dimension) {
      if (i === 0 || i === 1 || i === 7 || currentChannels & (1 << i))
        r.fail('Missing vertex channel ' + i)
      continue
    }
    const color = i === 2
    const half = i >= 3 && format === 1
    if (dimension !== dimensions[i] || (!half && format !== (color ? 2 : 0)))
      r.fail('Unsupported format or dimension for vertex channel ' + i)
    // Static meshes can interleave color and UVs with the geometric attributes.
    // In a split layout all color and UV data share the second stream.
    if (i >= 2 && i <= 6) attributes ??= stream
    if (stream > 1 || stream !== (i < 2 || i === 7 ? 0 : attributes) || offset !== strides[stream])
      r.fail('Unsupported stream or offset for vertex channel ' + i)
    strides[stream] = offset + dimension * (color ? 1 : half ? 2 : 4)
  }
  const bytes = r.blob('vertex data')
  const firstLength = vertexCount * strides[0]!
  const second = strides[1] ? Math.ceil(firstLength / 16) * 16 : firstLength
  if (bytes.count !== second + vertexCount * strides[1]!)
    r.fail('Inconsistent vertex buffer length')
  return {
    vertexCount,
    currentChannels,
    channels,
    strides,
    offsets: [bytes.offset, bytes.offset + second],
  }
}

async function readVertices(
  r: MeshReader,
  table: ReturnType<typeof vertexTable>,
  signal?: AbortSignal,
) {
  const { vertexCount, currentChannels, channels, strides, offsets } = table
  const positions = new Float32Array(vertexCount * 3)
  const normals = new Float32Array(positions.length)
  const tangents = new Float32Array(vertexCount * 4)
  const colors = channels[2]!.dimension ? new Uint8Array(vertexCount * 4) : null
  const uv = channels
    .slice(3, 7)
    .map((c) => (c.dimension ? new Float32Array(vertexCount * 2) : null))
  const outputs = [positions, normals, colors, ...uv, tangents]
  for (const [i, channel] of channels.entries()) {
    const out = outputs[i]
    if (!out) continue
    const { stream, offset, dimension } = channel
    const start = offsets[stream]! + offset
    for (let v = 0; v < vertexCount; v++) {
      if (signal && v && v % 32768 === 0) await checkpoint(signal)
      const at = start + v * strides[stream]!
      for (let d = 0; d < dimension; d++) {
        out[v * dimension + d] =
          i === 2 ? r.byte(at + d) : channel.format === 1 ? r.half(at + d * 2) : r.float(at + d * 4)
      }
    }
  }
  return { vertexCount, currentChannels, channels, positions, normals, tangents, colors, uv }
}

function readTail(r: MeshReader) {
  for (const [field, ranged] of packedFields) {
    if (r.uint()) r.fail('Unsupported compressed field ' + field)
    if (ranged) {
      r.float()
      r.float()
    }
    if (r.blob(field).count || r.byte()) r.fail('Unexpected packed data in ' + field)
    r.align()
  }
  if (r.uint()) r.fail('Unsupported compressed UV layout')
  const bounds = r.bounds()
  r.int() // Usage flags do not change the stored geometry.
  r.blob('baked convex collision mesh')
  r.blob('baked triangle collision mesh')
  r.finish()
  return bounds
}

type Table = ReturnType<MeshReader['table']>

async function readSkin(r: MeshReader, skin: Table, bind: Table, signal?: AbortSignal) {
  const inverseBind = new Float32Array(bind.count * 16)
  for (let i = 0; i < bind.count; i++) {
    if (signal && i && i % 16384 === 0) await checkpoint(signal)
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        inverseBind[i * 16 + col * 4 + row] = r.float(bind.offset + i * 64 + row * 16 + col * 4)
      }
    }
  }
  const weights = new Float32Array(skin.count * 4)
  const joints = new Int32Array(weights.length)
  for (let i = 0; i < skin.count; i++) {
    if (signal && i && i % 16384 === 0) await checkpoint(signal)
    for (let j = 0; j < 4; j++) {
      const at = skin.offset + i * 32 + j * 4
      const weight = r.float(at)
      const joint = r.int(at + 16)
      if (weight !== 0 && (joint < 0 || joint >= bind.count))
        r.fail('Invalid weighted bone slot ' + joint + ' for vertex ' + i, at + 16)
      weights[i * 4 + j] = weight
      joints[i * 4 + j] = joint
    }
  }
  return { inverseBind, weights, joints }
}

async function readIndices(
  r: MeshReader,
  table: Table,
  submeshes: readonly Submesh[],
  vertexCount: number,
  signal?: AbortSignal,
) {
  const indices = new Uint16Array(table.count / 2)
  for (const sub of submeshes) {
    const end = sub.firstVertex + sub.vertexCount
    if (end > vertexCount) r.fail('Submesh vertex range exceeds vertex count', table.offset)
    for (let i = sub.firstIndex; i < sub.firstIndex + sub.indexCount; i++) {
      if (signal && i && i % 65536 === 0) await checkpoint(signal)
      const at = table.offset + i * 2
      const index = r.index(at)
      if (index < sub.firstVertex || index >= end) r.fail('Index outside submesh vertex range', at)
      indices[i] = index
    }
  }
  return indices
}

/** Decode uncompressed one- and two-stream Mesh v8 data in original Unity coordinates. */
export async function readMesh(
  source: ByteSource,
  file: SerializedFile,
  pathId: bigint,
  signal?: AbortSignal,
): Promise<UnityMesh> {
  signal?.throwIfAborted()
  assertOrigin(source, file.metadata)
  assertOrigin(source, file.data)
  const range = locateObject(file, pathId)
  const object = file.objects.get(pathId)!
  const type = file.types[object.typeIndex]!
  assertOrigin(source, type.range)
  if (object.classId !== 43) throw new Error('Expected Mesh class for PathID ' + pathId)
  if (file.formatVersion !== 17 || !file.littleEndian || !/^5\.6\.\d+f\d+$/.test(file.unityVersion))
    throw new Error('Unsupported Mesh version or byte order: ' + file.unityVersion)
  if (!file.hasTypeTree) throw new Error('Missing Mesh type tree')
  checkMeshLayout(type)
  if (range.offset % 4 || range.length > maxWindow)
    throw new Error('Misaligned or excessive Mesh object at byte ' + range.offset)
  const bytes = await source.read(range.offset, range.length, signal)
  signal?.throwIfAborted()
  const r = new MeshReader(bytes, range, pathId)
  const name = r.string()
  const { submeshes, indexCount } = submeshTable(r)
  const shapes = shapeTable(r)
  const bind = r.table('bind pose', 64)
  // Name hashes can outnumber the slots retained in the bind pose array.
  // Only bind poses define the valid joint range.
  const boneNameHashes = new Uint32Array(r.count('bone name hash', 4))
  for (let i = 0; i < boneNameHashes.length; i++) boneNameHashes[i] = r.uint()
  const rootBoneNameHash = r.uint()
  if (r.byte()) r.fail('Unsupported Mesh compression')
  r.bool() // Is readable
  r.bool() // Keep vertices
  r.bool() // Keep indices
  r.align()
  const indexTable = r.blob('index buffer')
  if (indexTable.count !== indexCount * 2) r.fail('Inconsistent 16-bit index buffer length')
  const skin = r.table('skin', 32)
  const vertex = vertexTable(r)
  if (skin.count !== (bind.count ? vertex.vertexCount : 0)) r.fail('Inconsistent skin vertex count')
  const bounds = readTail(r)
  signal?.throwIfAborted()
  const indices = await readIndices(r, indexTable, submeshes, vertex.vertexCount, signal)
  const vertices = await readVertices(r, vertex, signal)
  const bones = await readSkin(r, skin, bind, signal)
  const blendShapes = await readShapes(r, shapes, vertex.vertexCount, signal)
  signal?.throwIfAborted()
  return {
    range,
    pathId,
    name,
    bounds,
    submeshes,
    indices,
    boneNameHashes,
    rootBoneNameHash,
    ...vertices,
    ...bones,
    blendShapes,
  }
}
