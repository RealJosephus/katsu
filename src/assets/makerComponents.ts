import type { ByteSource } from '../io/source'
import { readObjectFields, type ObjectFields } from './objectFields'
import type { PrefabNode } from './rig'
import type { SerializedFile } from './serialized'

export function makerReference(record: ObjectFields, field: string, type: string) {
  const links = record.links.pointers.filter((p) => p.field === field)
  const p = links[0]
  if (links.length !== 1 || p?.type !== 'PPtr<' + type + '>' || p.kind !== 'local')
    throw new Error('Invalid Maker component reference: ' + field)
  return p.pathId
}

/** Preserve prefab order for repeated scripts. A script ID is local to
 * its serialized file, while each instance has its own owner and range. */
export function makerComponentReader(
  source: ByteSource,
  file: SerializedFile,
  signal?: AbortSignal,
) {
  const scripts = new Map<bigint, string>()
  return async (node: PrefabNode) => {
    const found = new Map<string, ObjectFields[]>()
    for (const entry of node.components) {
      if (entry?.classId !== 114) continue
      const record = await readObjectFields(source, file, entry.pathId, signal)
      const id = makerReference(record, 'm_Script', 'MonoScript')
      if (
        file.objects.get(id)?.classId !== 115 ||
        makerReference(record, 'm_GameObject', 'GameObject') !== node.gameObjectId
      )
        throw new Error('Mismatched Maker component owner or script')
      let name = scripts.get(id)
      if (name === undefined) {
        const script = await readObjectFields(source, file, id, signal)
        const namespace = script.text('m_Namespace')
        name =
          script.text('m_AssemblyName') +
          '/' +
          (namespace ? namespace + '.' : '') +
          script.text('m_ClassName')
        scripts.set(id, name)
      }
      const list = found.get(name)
      if (list) list.push(record)
      else found.set(name, [record])
    }
    function all(name: string, assembly = 'Assembly-CSharp.dll'): readonly ObjectFields[] {
      return found.get(assembly + '/' + name) ?? []
    }
    return {
      all,
      one(name: string, assembly?: string) {
        const list = all(name, assembly)
        if (list.length !== 1) throw new Error('Missing or ambiguous Maker component: ' + name)
        return list[0]!
      },
    }
  }
}

export type MakerComponentReader = ReturnType<typeof makerComponentReader>
