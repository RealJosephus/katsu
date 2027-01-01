import { assertOrigin, type ByteSource } from '../io/source'
import { readMesh, type BlendShapes, type UnityMesh } from './mesh'
import {
  controllerCandidates,
  makerController,
  readController,
  readControllerArchive,
} from './makerController'
import type { PrefabHierarchy } from './rig'
import type { SerializedFile } from './serialized'
import type { UnityDecoder } from './unity'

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

/** Resolve only the controller and its target meshes. A head can also refer
 * to external materials, which must be resolved separately by the assembler. */
export async function resolveFace(
  stream: ByteSource,
  file: SerializedFile,
  signal?: AbortSignal,
  scope?: { hierarchy: PrefabHierarchy; meshes: ReadonlyMap<bigint, UnityMesh> },
): Promise<MakerFace> {
  const prefab = scope?.hierarchy
  const signature = { field: 'EyesCtrl', type: 'FBSCtrlEyes', script: 'FaceBlendShape' }
  const root = prefab?.nodes.get(prefab.roots[0]!)
  async function controller() {
    if (!prefab) return makerController(stream, file, signature, signal)
    assertOrigin(stream, prefab.origin)
    if (!root || prefab.roots.length !== 1) throw new Error('Missing Maker head root')
    const candidates = controllerCandidates(file, signature).filter((id) =>
      root.components.some((component) => component?.pathId === id),
    )
    if (candidates.length !== 1) throw new Error('Expected one Maker head face controller')
    const found = await readController(stream, file, signature, candidates[0]!, signal)
    if (found.ownerId !== root.gameObjectId) throw new Error('Invalid Maker face controller owner')
    return found
  }
  const { fields, local, rig } = await controller()
  const owners = prefab && new Set(Array.from(prefab.nodes.values(), (node) => node.gameObjectId))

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
      const objectId = local(target + '.ObjTarget', '$GameObject', 1)
      if (owners && !owners.has(objectId))
        throw new Error('Face target outside the selected Maker head')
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
    const mesh = scope ? scope.meshes.get(rendererId) : await readMesh(stream, file, meshId, signal)
    if (!mesh || mesh.pathId !== meshId) throw new Error('Missing Maker face geometry')
    assertOrigin(stream, mesh.range)
    const { name, positions, blendShapes: shapes } = mesh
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
  return readControllerArchive(source, decode, resolveFace, signal)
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
