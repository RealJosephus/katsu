import { assertOrigin, type ByteSource } from '../io/source'
import { readObjectFields, type ObjectFields } from './objectFields'
import type { ObjectPointer } from './objectLinks'
import type { PrefabHierarchy } from './rig'
import type { SerializedFile, SerializedObject } from './serialized'

interface MonoScript {
  readonly kind: 'local'
  readonly pathId: bigint
  readonly assembly: string
  readonly namespace: string
  readonly className: string
}

export type ScriptReference =
  | MonoScript
  | (Pick<ObjectPointer, 'fileId' | 'pathId' | 'external'> & {
      readonly kind: 'null' | 'external' | 'missing'
    })

interface PrefabBehaviour<T> {
  readonly pathId: bigint
  readonly transformId: bigint
  readonly gameObjectId: bigint
  readonly slot: number
  readonly enabled: boolean
  readonly script: ScriptReference
  readonly controller: T
}

/** Script identity comes from the serialized object, never a component name
 * or a field shared by two scripts. No managed code is loaded or invoked. */
export async function readPrefabBehaviours<T>(
  source: ByteSource,
  file: SerializedFile,
  hierarchy: PrefabHierarchy,
  project: (script: ScriptReference, data: ObjectFields, fields: ReadonlyMap<string, string>) => T,
  signal?: AbortSignal,
): Promise<readonly PrefabBehaviour<T>[]> {
  signal?.throwIfAborted()
  assertOrigin(source, file.metadata)
  assertOrigin(source, hierarchy.origin)
  const scripts = new Map<bigint, MonoScript>()
  const results: PrefabBehaviour<T>[] = []
  const layouts = new Map<number, ReadonlyMap<string, string>>()
  let bytes = 0,
    links = 0
  async function read(record: SerializedObject) {
    bytes += record.range.length
    if (bytes > 16 * 1024 * 1024)
      throw new RangeError('Prefab scripts exceed the inspection byte budget')
    const data = await readObjectFields(source, file, record.pathId, signal)
    links += data.links.pointers.length
    if (links > 65536) throw new RangeError('Too many prefab script links')
    return data
  }
  async function resolve(
    component: SerializedObject,
    pointer: ObjectPointer,
  ): Promise<ScriptReference> {
    const { pathId, fileId, kind, external } = pointer
    const type = file.types[component.typeIndex]!
    const entry = file.scripts[type.scriptTypeIndex]
    if (entry && (entry.fileIndex !== fileId || entry.pathId !== pathId))
      throw new Error('Mismatched script table entry at component ' + component.pathId)
    if (kind !== 'local') return { kind, pathId, fileId, external }
    const cached = scripts.get(pathId)
    if (cached) return cached
    const record = file.objects.get(pathId)!
    if (record.classId !== 115) throw new Error('Expected MonoScript at PathID ' + pathId)
    const fields = await read(record)
    const script: MonoScript = {
      kind,
      pathId,
      assembly: fields.text('m_AssemblyName'),
      namespace: fields.text('m_Namespace'),
      className: fields.text('m_ClassName'),
    }
    scripts.set(pathId, script)
    return script
  }
  for (const node of hierarchy.nodes.values()) {
    for (const [slot, component] of node.components.entries()) {
      if (component?.classId !== 114) continue
      if (results.length >= 4096) throw new RangeError('Too many prefab behaviours')
      const { pathId, typeIndex } = component
      let layout = layouts.get(typeIndex)
      if (!layout) {
        const nodes = file.types[typeIndex]!.nodes
        if (nodes?.[0]?.type !== 'MonoBehaviour')
          throw new Error('Expected a MonoBehaviour tree at ' + pathId)
        const fields = nodes.filter((n) => n.level === 1)
        layout = new Map(fields.map((n) => [n.name, n.type]))
        if (layout.size !== fields.length) throw new Error('Duplicate behaviour field at ' + pathId)
        if (layout.get('m_Name') !== 'string')
          throw new Error('Invalid behaviour name at ' + pathId)
        layouts.set(typeIndex, layout)
      }
      const fields = await read(component)
      const owner = fields.links.pointers.find((p) => p.field === 'm_GameObject')
      if (
        owner?.type !== 'PPtr<GameObject>' ||
        owner.kind !== 'local' ||
        owner.pathId !== node.gameObjectId
      )
        throw new Error('Invalid behaviour owner at ' + pathId)
      const ref = fields.links.pointers.find((p) => p.field === 'm_Script')
      if (ref?.type !== 'PPtr<MonoScript>')
        throw new Error('Expected a MonoScript reference at ' + pathId)
      const script = await resolve(component, ref)
      results.push({
        pathId,
        transformId: node.id,
        gameObjectId: node.gameObjectId,
        slot,
        enabled: fields.flag('m_Enabled', 'UInt8'),
        script,
        controller: project(script, fields, layout),
      })
    }
  }
  signal?.throwIfAborted()
  assertOrigin(source, file.metadata)
  return results
}
