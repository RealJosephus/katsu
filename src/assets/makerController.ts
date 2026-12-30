import type { ByteSource } from '../io/source'
import { readObjectFields } from './objectFields'
import { rigFields } from './rigFields'
import { readSerializedFile, type SerializedFile } from './serialized'
import { cachedUnityFile, readUnityDirectory, type UnityDecoder } from './unity'

export async function readControllerArchive<T>(
  source: ByteSource,
  decode: UnityDecoder,
  resolve: (stream: ByteSource, file: SerializedFile, signal?: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
) {
  const tree = await readUnityDirectory(source, decode, signal)
  const files = tree.files.filter((f) => (f.flags & 4) !== 0)
  if (files.length !== 1) throw new Error('Expected one serialized Maker controller file')
  const stream = cachedUnityFile(source, tree, files[0]!.ordinal, decode)
  try {
    return await resolve(stream, await readSerializedFile(stream, signal), signal)
  } finally {
    stream.clearCache()
  }
}

interface ControllerSignature {
  readonly field: string
  readonly type: string
  readonly script: string
}

export function controllerCandidates(file: SerializedFile, signature: ControllerSignature) {
  return [...file.objects.values()]
    .filter(
      (o) =>
        o.classId === 114 &&
        file.types[o.typeIndex]?.nodes?.some(
          (n) => n.name === signature.field && n.type === signature.type,
        ),
    )
    .map((o) => o.pathId)
}

export async function makerController(
  stream: ByteSource,
  file: SerializedFile,
  signature: ControllerSignature,
  signal?: AbortSignal,
) {
  const candidates = controllerCandidates(file, signature)
  if (candidates.length !== 1) throw new Error('Expected one ' + signature.script + ' controller')
  return readController(stream, file, signature, candidates[0]!, signal)
}

/** A field name alone is not a script identity. Check the script and owner
 * in the same serialized file before following controller-specific links. */
export async function readController(
  stream: ByteSource,
  file: SerializedFile,
  signature: ControllerSignature,
  id: bigint,
  signal?: AbortSignal,
) {
  const fields = await readObjectFields(stream, file, id, signal)
  function local(field: string, type: string, classId: number) {
    const pointer = fields.links.pointers.find((p) => p.field === field)
    if (
      pointer?.kind !== 'local' ||
      pointer.type !== 'PPtr<' + type + '>' ||
      file.objects.get(pointer.pathId)?.classId !== classId
    )
      throw new Error('Invalid local Maker controller reference at ' + field)
    return pointer.pathId
  }

  const script = await readObjectFields(stream, file, local('m_Script', 'MonoScript', 115), signal)
  const rig = rigFields(stream, file)
  const ownerId = local('m_GameObject', 'GameObject', 1)
  const owner = await rig(ownerId, 'GameObject', signal)
  if (
    script.text('m_ClassName') !== signature.script ||
    script.text('m_Namespace') !== '' ||
    script.text('m_AssemblyName') !== 'Assembly-CSharp.dll' ||
    !fields.flag('m_Enabled', 'UInt8') ||
    !owner.pointers('m_Component', 'Component').includes(id)
  )
    throw new Error('Invalid ' + signature.script + ' controller')

  return { fields, local, rig, ownerId }
}
