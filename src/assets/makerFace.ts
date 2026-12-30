import type { ByteSource } from '../io/source'
import { readMesh, type BlendShapes } from './mesh'
import { readObjectFields, type ObjectFields } from './objectFields'
import { rigFields } from './rigFields'
import { readSerializedFile, type SerializedFile } from './serialized'
import { cachedUnityFile, readUnityDirectory, type UnityDecoder } from './unity'

const controls = { brows: 'EyebrowCtrl', eyes: 'EyesCtrl', mouth: 'MouthCtrl' } as const
export type FaceControl = keyof typeof controls
export interface FaceBinding {
  readonly control: FaceControl
  readonly patterns: readonly { readonly close: number; readonly open: number }[]
}
export interface FaceTarget {
  readonly objectId: bigint
  readonly rendererId: bigint
  readonly meshId: bigint
  readonly name: string
  readonly positions: Float32Array
  readonly shapes: BlendShapes
  readonly bindings: readonly FaceBinding[]
}
export interface MakerFace {
  readonly targets: readonly FaceTarget[]
  readonly blink: { readonly frequency: number; readonly speed: number }
  readonly correction: { readonly up: number; readonly down: number; readonly side: number }
}

function local(
  fields: ObjectFields,
  file: SerializedFile,
  field: string,
  type: string,
  classId: number,
) {
  const pointer = fields.links.pointers.find((p) => p.field === field)
  if (
    pointer?.kind !== 'local' ||
    pointer.type !== 'PPtr<' + type + '>' ||
    file.objects.get(pointer.pathId)?.classId !== classId
  )
    throw new Error('Invalid local Maker face reference at ' + field)
  return pointer.pathId
}

/** Resolve only the controller and its target meshes. A head can also refer
 * to external materials, which must be resolved separately by the assembler. */
async function resolveFace(
  stream: ByteSource,
  file: SerializedFile,
  signal?: AbortSignal,
): Promise<MakerFace> {
  const candidates = [...file.objects.values()].filter(
    (o) =>
      o.classId === 114 &&
      file.types[o.typeIndex]?.nodes?.some(
        (n) => n.name === 'EyesCtrl' && n.type === 'FBSCtrlEyes',
      ),
  )
  if (candidates.length !== 1) throw new Error('Expected one Maker face controller')
  const id = candidates[0]!.pathId
  const fields = await readObjectFields(stream, file, id, signal)
  const script = await readObjectFields(
    stream,
    file,
    local(fields, file, 'm_Script', 'MonoScript', 115),
    signal,
  )
  const rig = rigFields(stream, file)
  const owner = await rig(
    local(fields, file, 'm_GameObject', 'GameObject', 1),
    'GameObject',
    signal,
  )
  if (
    script.text('m_ClassName') !== 'FaceBlendShape' ||
    script.text('m_Namespace') !== '' ||
    script.text('m_AssemblyName') !== 'Assembly-CSharp.dll' ||
    !fields.flag('m_Enabled', 'UInt8') ||
    !owner.pointers('m_Component', 'Component').includes(id)
  )
    throw new Error('Invalid Maker face controller')

  const frequency = fields.byte('BlinkCtrl.BlinkFrequency')
  const speed = fields.float('BlinkCtrl.BaseSpeed')
  const correction = {
    up: fields.float('EyeLookUpCorrect'),
    down: fields.float('EyeLookDownCorrect'),
    side: fields.float('EyeLookSideCorrect'),
  }
  if (
    !frequency ||
    speed <= 0 ||
    Object.values(correction).some((v) => v < 0 || v > 1) ||
    !fields.flag('EyebrowCtrl.SyncBlink', 'UInt8')
  )
    throw new Error('Unsupported Maker blink or gaze settings')

  const groups = new Map<bigint, FaceBinding[]>()
  for (const control of Object.keys(controls) as FaceControl[]) {
    const prefix = controls[control]
    const path = prefix + '.FBSTarget'
    const count = fields.count(path)
    if (
      count < 1 ||
      count > 32 ||
      fields.float(prefix + '.OpenMin') !== 0 ||
      fields.float(prefix + '.OpenMax') !== 1 ||
      fields.float(prefix + '.FixedRate') >= 0
    )
      throw new Error('Unsupported Maker face control: ' + prefix)
    const size = fields.count(path + '[0].PtnSet')
    if (size < 1 || size > 256) throw new Error('Invalid Maker face pattern count')
    for (let i = 0; i < count; i++) {
      const target = path + '[' + i + ']'
      const objectId = local(fields, file, target + '.ObjTarget', '$GameObject', 1)
      const bindings = groups.get(objectId) ?? []
      if (bindings.some((b) => b.control === control) || fields.count(target + '.PtnSet') !== size)
        throw new Error('Duplicate or inconsistent Maker face target: ' + target)
      const patterns = Array.from({ length: size }, (_, j) => {
        const key = target + '.PtnSet[' + j + ']'
        return { close: fields.int(key + '.Close'), open: fields.int(key + '.Open') }
      })
      bindings.push({ control, patterns })
      groups.set(objectId, bindings)
    }
  }

  const targets: FaceTarget[] = []
  let budget = 64 * 1024 * 1024
  for (const [objectId, bindings] of groups) {
    const object = await rig(objectId, 'GameObject', signal)
    const renderers = object
      .pointers('m_Component', 'Component')
      .filter((p) => p !== null && file.objects.get(p)?.classId === 137)
    const rendererId = renderers[0]
    if (renderers.length !== 1 || !rendererId)
      throw new Error('Expected one face renderer at PathID ' + objectId)
    const renderer = await rig(rendererId, 'SkinnedMeshRenderer', signal)
    const meshId = renderer.pointer('m_Mesh', 'Mesh')
    if (
      renderer.pointer('m_GameObject', 'GameObject') !== objectId ||
      !meshId ||
      renderer.weights().some((v) => v !== 0)
    )
      throw new Error('Invalid face renderer at PathID ' + rendererId)
    budget -= file.objects.get(meshId)!.range.length
    if (budget < 0) throw new RangeError('Maker face mesh budget exceeded')
    const { name, positions, blendShapes: shapes } = await readMesh(stream, file, meshId, signal)
    const channels = new Map<number, FaceControl>()
    for (const { control, patterns } of bindings)
      for (const { close, open } of patterns)
        for (const index of [close, open]) {
          if (!shapes.channels[index] || (channels.has(index) && channels.get(index) !== control))
            throw new Error('Invalid or overlapping face channel ' + index + ' on ' + name)
          channels.set(index, control)
        }
    targets.push({ objectId, rendererId, meshId, name, positions, shapes, bindings })
  }
  return { targets, blink: { frequency, speed }, correction }
}

export async function readMakerFace(
  source: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const tree = await readUnityDirectory(source, decode, signal)
  const files = tree.files.filter((f) => (f.flags & 4) !== 0)
  if (files.length !== 1) throw new Error('Expected one serialized Maker head file')
  const stream = cachedUnityFile(source, tree, files[0]!.ordinal, decode)
  try {
    return await resolveFace(stream, await readSerializedFile(stream, signal), signal)
  } finally {
    stream.clearCache()
  }
}

export function faceTransfers(face: MakerFace) {
  const transfers = new Set<ArrayBuffer>()
  for (const { positions, shapes } of face.targets) {
    for (const field of [
      positions,
      shapes.indices,
      shapes.positions,
      shapes.normals,
      shapes.tangents,
      shapes.fullWeights,
    ])
      if (field.buffer instanceof ArrayBuffer) transfers.add(field.buffer)
  }
  return [...transfers]
}
