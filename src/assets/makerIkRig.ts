import type { ByteSource } from '../io/source'
import { readObjectFields, type ObjectFields } from './objectFields'
import type { PrefabHierarchy, PrefabNode } from './rig'
import type { SerializedFile } from './serialized'

function reference(record: ObjectFields, field: string, type: string) {
  const links = record.links.pointers.filter((p) => p.field === field)
  const p = links[0]
  if (links.length !== 1 || p?.type !== 'PPtr<' + type + '>' || p.kind !== 'local')
    throw new Error('Invalid Maker IK reference: ' + field)
  return p.pathId
}

/** Resolve the original component owner and script on the body prefab.
 * Studio's setup component and its saved control numbers do not apply here. */
export async function readMakerIkRig(
  source: ByteSource,
  file: SerializedFile,
  hierarchy: PrefabHierarchy,
  paths: ReadonlyMap<bigint, string>,
  signal?: AbortSignal,
) {
  const scripts = new Map<bigint, string>()
  async function components(node: PrefabNode, requested: readonly string[]) {
    const found = new Map<string, ObjectFields>()
    for (const entry of node.components) {
      if (entry?.classId !== 114) continue
      const record = await readObjectFields(source, file, entry.pathId, signal)
      const id = reference(record, 'm_Script', 'MonoScript')
      if (
        file.objects.get(id)?.classId !== 115 ||
        reference(record, 'm_GameObject', 'GameObject') !== node.gameObjectId
      )
        throw new Error('Mismatched Maker IK component owner or script')
      let name = scripts.get(id)
      if (name === undefined) {
        const script = await readObjectFields(source, file, id, signal)
        name = script.text('m_Namespace') + '.' + script.text('m_ClassName')
        scripts.set(id, name)
      }
      if (!requested.includes(name)) continue
      if (found.has(name)) throw new Error('Ambiguous Maker IK component: ' + name)
      found.set(name, record)
    }
    return requested.map((name) => {
      const record = found.get(name)
      if (!record) throw new Error('Missing Maker IK component: ' + name)
      return record
    })
  }
  const owner = hierarchy.nodes.get(hierarchy.roots[0]!)
  if (!owner?.activeInHierarchy || hierarchy.roots.length !== 1)
    throw new Error('Invalid Maker IK root')
  const records = await components(owner, [
    'RootMotion.FinalIK.FullBodyBipedIK',
    'Illusion.Component.Correct.IKCorrect',
  ])
  const solver = records[0]!
  const correct = records[1]!
  // The prefab stores the solver disabled. A matching motion state enables
  // both the solver and its target processes at runtime.
  const initiallyEnabled = solver.flag('m_Enabled', 'UInt8')
  if (
    solver.count('solver.effectors') !== 9 ||
    solver.count('solver.chain') !== 5 ||
    correct.count('_list') !== 13
  )
    throw new Error('Invalid Maker IK layout')
  // Correction order differs from solver order. Join by Transform and
  // verify that the process is attached to that same GameObject.
  const processes = new Map<bigint, bigint>()
  for (let i = 0; i < 13; i++) {
    const row = '_list[' + i + '].'
    const id = reference(correct, row + 'component', '$Component')
    if (processes.has(id) || correct.int(row + 'type') !== 1)
      throw new Error('Invalid Maker IK correction: ' + row)
    processes.set(id, reference(correct, row + '_process', '$BaseProcess'))
  }
  async function target(field: string) {
    const id = reference(solver, field, '$Transform')
    const node = hierarchy.nodes.get(id)
    const path = paths.get(id)
    if (!node?.activeInHierarchy || !path || !processes.has(id))
      throw new Error('Invalid Maker IK target: ' + field)
    const attached = await components(node, [
      'Illusion.Component.Correct.BaseData',
      'Illusion.Component.Correct.Process.IKBeforeProcess',
    ])
    if (attached[1]!.int('type') !== 1 || attached[1]!.links.pathId !== processes.get(id))
      throw new Error('Unsupported Maker IK correction: ' + path)
    processes.delete(id)
    return path
  }
  const effectors: string[] = []
  const poles: string[] = []
  for (let i = 0; i < 9; i++) effectors.push(await target('solver.effectors[' + i + '].target'))
  for (let i = 1; i <= 4; i++)
    poles.push(await target('solver.chain[' + i + '].bendConstraint.bendGoal'))
  return { range: solver.links.range, initiallyEnabled, effectors, poles }
}

export type MakerIkRig = Awaited<ReturnType<typeof readMakerIkRig>>
