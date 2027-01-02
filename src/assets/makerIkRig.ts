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

function readChains(solver: ObjectFields, paths: ReadonlyMap<bigint, string>) {
  function joint(field: string) {
    const path = paths.get(reference(solver, 'solver.' + field, '$Transform'))
    if (!path) throw new Error('Unbound Maker IK joint: ' + field)
    return path
  }
  function weight(field: string) {
    const n = solver.float('solver.' + field)
    if (n < 0 || n > 1) throw new Error('Invalid Maker IK weight: ' + field)
    return n
  }
  const iterations = solver.int('solver.iterations')
  const root = joint('rootNode')
  const order = solver.words('solver.chain[0].children', 'int')
  if (
    iterations < 1 ||
    iterations > 32 ||
    solver.float('timeStep') !== 0 ||
    weight('IKPositionWeight') !== 1 ||
    solver.count('solver.chain[0].nodes') !== 1 ||
    joint('chain[0].nodes[0].transform') !== root ||
    joint('effectors[0].bone') !== root ||
    order.length !== 4 ||
    order.some((x, i) => x !== i + 1) ||
    solver.count('solver.chain[0].childConstraints') !== 4 ||
    solver.count('solver.limbMappings') !== 4 ||
    weight('chain[0].pin') !== 0
  )
    throw new Error('Unsupported Maker IK root chain')
  // The nine serialized weights are separate from the four end weights
  // selected by MotionIK. Body and proximal controls stay unpinned here.
  for (let i = 0; i < 9; i++) {
    const field = 'effectors[' + i + '].'
    if (
      weight(field + 'maintainRelativePositionWeight') !== 0 ||
      (i < 5 && (weight(field + 'positionWeight') !== 0 || weight(field + 'rotationWeight') !== 0))
    )
      throw new Error('Unsupported Maker IK effector: ' + i)
  }
  const limbs = Array.from(order, (index, i) => {
    const chain = 'chain[' + index + '].'
    const mapping = 'limbMappings[' + i + '].'
    const upper = joint(chain + 'nodes[0].transform')
    const middle = joint(chain + 'nodes[1].transform')
    const end = joint(chain + 'nodes[2].transform')
    if (
      solver.count('solver.' + chain + 'nodes') !== 3 ||
      solver.count('solver.' + chain + 'children') ||
      solver.count('solver.' + chain + 'childConstraints') ||
      weight(chain + 'pull') !== 1 ||
      weight(chain + 'push') !== 0 ||
      weight(chain + 'reach') !== 0 ||
      !middle.startsWith(upper + '/') ||
      !end.startsWith(middle + '/') ||
      joint(mapping + 'bone1') !== upper ||
      joint(mapping + 'bone2') !== middle ||
      joint(mapping + 'bone3') !== end ||
      joint('effectors[' + index + '].bone') !== upper ||
      joint('effectors[' + (index + 4) + '].bone') !== end
    )
      throw new Error('Unsupported Maker IK limb: ' + i)
    const parentField = 'solver.' + mapping + 'parentBone'
    const shoulder = i < 2 ? joint(mapping + 'parentBone') : null
    const parent = solver.links.pointers.filter((p) => p.field === parentField)
    if (
      weight(mapping + 'weight') !== 1 ||
      weight(mapping + 'maintainRotationWeight') !== (i < 2 ? 0 : 1) ||
      (shoulder
        ? !upper.startsWith(shoulder + '/')
        : parent.length !== 1 ||
          parent[0]!.kind !== 'null' ||
          parent[0]!.type !== 'PPtr<$Transform>')
    )
      throw new Error('Unsupported Maker IK mapping: ' + i)
    return { upper, middle, end, shoulder }
  })
  if (new Set([root, ...limbs.flatMap((l) => [l.upper, l.middle, l.end])]).size !== 13)
    throw new Error('Overlapping Maker IK chains')
  const stiffness = weight('spineStiffness')
  const links = Array.from(order, (_, i) => {
    const field = 'chain[0].childConstraints[' + i + '].'
    const left = joint(field + 'bone1')
    const right = joint(field + 'bone2')
    const a = limbs.findIndex((l) => l.upper === left)
    const b = limbs.findIndex((l) => l.upper === right)
    if (a < 0 || b < 0 || a === b) throw new Error('Invalid Maker IK constraint: ' + i)
    // At pose read, spine stiffness overrides the two diagonal compression coefficients.
    const push = i < 2 ? Math.fround(1 - stiffness) : weight(field + 'pushElasticity')
    return { a, b, push, pull: weight(field + 'pullElasticity') }
  })
  const spine = 'spineMapping.'
  const passes = solver.int('solver.' + spine + 'iterations')
  if (
    solver.count('solver.' + spine + 'spineBones') !== 4 ||
    passes < 1 ||
    passes > 32 ||
    solver.count('solver.boneMappings') !== 1 ||
    weight('boneMappings[0].maintainRotationWeight') !== 1 ||
    ['leftUpperArmBone', 'rightUpperArmBone', 'leftThighBone', 'rightThighBone'].some(
      (field, i) => joint(spine + field) !== limbs[i]!.upper,
    ) ||
    !solver.flag('solver.effectors[0].effectChildNodes', 'UInt8') ||
    solver.count('solver.effectors[0].childBones') !== 2 ||
    joint('effectors[0].childBones[0]') !== limbs[2]!.upper ||
    joint('effectors[0].childBones[1]') !== limbs[3]!.upper
  )
    throw new Error('Unsupported Maker IK torso mapping')
  const bones = Array.from({ length: 4 }, (_, i) => joint(spine + 'spineBones[' + i + ']'))
  const head = joint('boneMappings[0].bone')
  const origin = joint('root')
  const branch = [origin, ...bones, head]
  if (bones[1] !== root || branch.some((p, i) => i > 0 && !p.startsWith(branch[i - 1]! + '/')))
    throw new Error('Invalid Maker IK spine')
  const torso = { bones, head, passes, twist: weight(spine + 'twistWeight') }
  const pull = { vertical: weight('pullBodyVertical'), horizontal: weight('pullBodyHorizontal') }
  return { root, limbs, iterations, links, origin, torso, pull }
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
  const chains = readChains(solver, paths)
  if (
    [chains.root, ...chains.limbs.flatMap((l) => [l.upper, l.middle, l.end])].some(
      (p) => effectors.includes(p) || poles.includes(p),
    )
  )
    throw new Error('Maker IK target drives its own joint')
  return { range: solver.links.range, initiallyEnabled, effectors, poles, chains }
}

export type MakerIkRig = Awaited<ReturnType<typeof readMakerIkRig>>
