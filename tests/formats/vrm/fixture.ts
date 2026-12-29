import type { RecordValue } from '../../../src/formats/glb'

// Build the hierarchy independently of the reader. Both scenes use original
// node IDs, including two unbound helpers and a detached accessory root.
export function fixture(legacy = false) {
  const nodes: RecordValue[] = []
  const bones: Record<string, { node: number }> = {}
  const legacyBones: { bone: string; node: number }[] = []
  function append(name: string, parent?: number, translation = [0, 0, 0], assigned = true) {
    const node = nodes.length
    nodes.push({ name, translation })
    if (parent !== undefined) {
      const p = nodes[parent]!
      const children = (p.children ??= []) as number[]
      children.push(node)
    }
    if (assigned) {
      bones[name] = { node }
      legacyBones.push({ bone: name, node })
    }
    return node
  }
  const other = append('Backdrop', undefined, undefined, false)
  const hips = append('hips', undefined, [0, 1, 0])
  const spine = append('spine', hips, [0, 0.2, 0])
  const torso = legacy ? append('chest', spine, [0, 0.1, 0]) : spine
  const neck = legacy ? append('neck', torso, [0, 0.2, 0]) : torso
  append('head', neck, [0, 0.17, 0])
  const rest = append('Attachment', hips, [0, 0, 1], false)
  for (const side of ['left', 'right']) {
    const sign = (side === 'left' ? 1 : -1) * (legacy ? -1 : 1)
    const upper = append(side + 'UpperArm', torso, [sign * 0.16, 0, 0])
    const helper = append('Roll', upper, [sign * 0.05, 0, 0], false)
    const lower = append(side + 'LowerArm', helper, [sign * 0.2, 0, 0])
    append(side + 'Hand', lower, [sign * 0.2, 0, 0])
    const thigh = append(side + 'UpperLeg', hips, [sign * 0.1, 0, 0])
    const knee = append(side + 'LowerLeg', thigh, [0, -0.5, 0])
    append(side + 'Foot', knee, [0, -0.45, 0])
  }
  const pivot = append('Anchor', undefined, undefined, false)
  nodes[pivot]!.children = [hips]
  const extra = append('Badge', undefined, [0, 2, 0], false)
  const key = legacy ? 'VRM' : 'VRMC_vrm'
  const meta: RecordValue = legacy
    ? {
        title: 'First',
        author: 'A, B',
        allowedUserName: 'OnlyAuthor',
        licenseName: 'Other',
        otherLicenseUrl: 'urn:local',
      }
    : {
        name: 'Second',
        authors: ['A', 'B'],
        licenseUrl: 'https://vrm.dev/licenses/1.0/',
        allowRedistribution: false,
        references: [],
      }
  const extension: RecordValue = {
    specVersion: legacy ? '0.0' : '1.0',
    meta,
    humanoid: { humanBones: legacy ? legacyBones : bones },
  }
  const extensions: RecordValue = { [key]: extension }
  const active = { nodes: [pivot, extra] }
  const root: RecordValue = {
    asset: { version: '2.0' },
    extensions,
    extensionsUsed: [key],
    nodes,
    scenes: [{ nodes: [other] }, active],
    scene: 1,
    buffers: [{ byteLength: 4 }],
  }
  const id = (name: string) => bones[name]!.node
  return {
    root,
    meta,
    extension,
    extensions,
    bones,
    id,
    nodes,
    legacyBones,
    active,
    other,
    pivot,
    rest,
    extra,
    append,
  }
}
