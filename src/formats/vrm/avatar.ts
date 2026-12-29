import { check, record, table, uint, type RecordValue } from '../glb'
import { avatarTransform, type AvatarTransform } from './avatarTransforms'

export interface AvatarNode extends AvatarTransform {
  readonly id: number
  readonly name: string
  readonly parent: number | null
  readonly children: readonly number[]
  readonly mesh: number | null
  readonly skin: number | null
}

export interface Avatar {
  readonly version: '0.x' | '1.0'
  readonly specVersion: string
  readonly exporterVersion: string | null
  readonly front: '-Z' | '+Z'
  readonly name: string
  readonly authors: readonly string[]
  /** Original metadata, including license conditions. No permissions are inferred. */
  readonly meta: Readonly<RecordValue>
  readonly scene: number
  readonly roots: readonly number[]
  /** Active scene only, in parent-first order. Keys are original node indices. */
  readonly nodes: ReadonlyMap<number, AvatarNode>
  /** Humanoid bindings keyed by VRM 1.0 names. */
  readonly humanBones: ReadonlyMap<string, number>
  /** The source generation's names, before thumb mapping. */
  readonly sourceBones: ReadonlyMap<string, number>
}

function text(value: unknown, path: string): string {
  check(typeof value === 'string', 'Expected text at ' + path)
  return value
}

function reference(value: unknown, list: unknown, path: string) {
  const id = uint(value, path)
  check(Array.isArray(list) && id < list.length, 'Reference outside table at ' + path)
  return id
}

function metadata(root: RecordValue, extension: RecordValue, legacy: boolean) {
  const meta = record(extension.meta, 'VRM meta')
  const exporterVersion =
    extension.exporterVersion === undefined
      ? null
      : text(extension.exporterVersion, 'exporterVersion')
  const name = legacy
    ? text(meta.title === undefined ? '' : meta.title, 'meta.title')
    : text(meta.name, 'meta.name')
  const authors: string[] = []
  function choice(key: string, values: readonly string[]) {
    const value = meta[key]
    if (value !== undefined)
      check(typeof value === 'string' && values.includes(value), 'Invalid meta.' + key)
  }
  for (const k of ['version', 'contactInformation', 'otherLicenseUrl'])
    if (meta[k] !== undefined) text(meta[k], 'meta.' + k)
  if (legacy) {
    if (meta.author !== undefined) authors.push(text(meta.author, 'meta.author'))
    for (const k of ['reference', 'otherPermissionUrl'])
      if (meta[k] !== undefined) text(meta[k], 'meta.' + k)
    choice('allowedUserName', ['OnlyAuthor', 'ExplicitlyLicensedPerson', 'Everyone'])
    for (const k of ['violentUssageName', 'sexualUssageName', 'commercialUssageName'])
      choice(k, ['Disallow', 'Allow'])
    choice('licenseName', [
      'Redistribution_Prohibited',
      'CC0',
      'CC_BY',
      'CC_BY_NC',
      'CC_BY_SA',
      'CC_BY_NC_SA',
      'CC_BY_ND',
      'CC_BY_NC_ND',
      'Other',
    ])
    if (meta.texture !== undefined && meta.texture !== -1)
      reference(meta.texture, root.textures, 'meta.texture')
  } else {
    check(name.length > 0, 'Empty meta.name')
    check(Array.isArray(meta.authors) && meta.authors.length, 'Expected non-empty meta.authors')
    for (const value of meta.authors) {
      const author = text(value, 'meta.authors')
      check(author.length, 'Empty author in meta.authors')
      authors.push(author)
    }
    check(
      meta.licenseUrl === 'https://vrm.dev/licenses/1.0/',
      'Unsupported VRM 1.0 meta.licenseUrl',
    )
    for (const k of ['copyrightInformation', 'thirdPartyLicenses'])
      if (meta[k] !== undefined) text(meta[k], 'meta.' + k)
    if (meta.references !== undefined) {
      check(Array.isArray(meta.references), 'Invalid meta.references')
      for (const value of meta.references) text(value, 'meta.references')
    }
    choice('avatarPermission', ['onlyAuthor', 'onlySeparatelyLicensedPerson', 'everyone'])
    choice('commercialUsage', ['personalNonProfit', 'personalProfit', 'corporation'])
    choice('creditNotation', ['required', 'unnecessary'])
    choice('modification', ['prohibited', 'allowModification', 'allowModificationRedistribution'])
    for (const k of [
      'allowExcessivelyViolentUsage',
      'allowExcessivelySexualUsage',
      'allowPoliticalOrReligiousUsage',
      'allowAntisocialOrHateUsage',
      'allowRedistribution',
    ])
      if (meta[k] !== undefined) check(typeof meta[k] === 'boolean', 'Invalid meta.' + k)
    if (meta.thumbnailImage !== undefined)
      reference(meta.thumbnailImage, root.images, 'meta.thumbnailImage')
  }
  return { name, authors, exporterVersion, meta: structuredClone(meta) }
}

function activeScene(root: RecordValue) {
  check(
    Array.isArray(root.nodes) && root.nodes.length <= 65536,
    'Missing or excessive VRM node table',
  )
  const raw = table(root.nodes, 'nodes')
  check(
    Array.isArray(root.scenes) && root.scenes.length <= 65536,
    'Missing or excessive VRM scene table',
  )
  const scenes = table(root.scenes, 'scenes')
  check(root.scene !== undefined || scenes.length === 1, 'Ambiguous active scene')
  const scene = reference(root.scene === undefined ? 0 : root.scene, scenes, 'scene')
  const parents = new Int32Array(raw.length).fill(-1)
  const children: number[][] = []
  for (const [id, row] of raw.entries()) {
    const path = 'nodes[' + id + '].children'
    const list: number[] = []
    if (row.children !== undefined) {
      check(Array.isArray(row.children) && row.children.length <= raw.length, 'Invalid ' + path)
      for (const value of row.children) {
        const child = reference(value, raw, path)
        check(parents[child] === -1, 'Duplicate or multiple parents for node ' + child)
        parents[child] = id
        list.push(child)
      }
    }
    children.push(list)
  }
  // With at most one incoming edge, every node outside the root forest
  // belongs to a cycle or is below one. Check disconnected nodes as well.
  const forest: number[] = []
  for (const [id, parent] of parents.entries()) if (parent === -1) forest.push(id)
  for (const id of forest) for (const child of children[id]!) forest.push(child)
  check(forest.length === raw.length, 'Cycle in VRM node hierarchy')

  const roots: number[] = []
  let visits = 0
  for (const [i, s] of scenes.entries()) {
    if (s.nodes === undefined && i !== scene) continue
    const path = 'scenes[' + i + '].nodes'
    check(
      Array.isArray(s.nodes) && s.nodes.length && s.nodes.length <= raw.length,
      'Invalid ' + path,
    )
    const seen = new Set<number>()
    for (const value of s.nodes) {
      check(++visits <= 262144, 'Excessive scene root references')
      const id = reference(value, raw, path)
      check(!seen.has(id) && parents[id] === -1, 'Duplicate or non-root scene node ' + id)
      seen.add(id)
      if (i === scene) roots.push(id)
    }
  }

  const nodes = new Map<number, AvatarNode>()
  const stack = roots.slice().reverse()
  while (stack.length) {
    const id = stack.pop()!
    const path = 'nodes[' + id + ']'
    const row = raw[id]!
    const parent = parents[id]!
    const mesh = row.mesh === undefined ? null : reference(row.mesh, root.meshes, path + '.mesh')
    const skin = row.skin === undefined ? null : reference(row.skin, root.skins, path + '.skin')
    check(skin === null || mesh !== null, 'Skin without a mesh at ' + path)
    const list = children[id]!
    nodes.set(id, {
      id,
      name: row.name === undefined ? '' : text(row.name, path + '.name'),
      parent: parent < 0 ? null : parent,
      children: list,
      mesh,
      skin,
      ...avatarTransform(row, path),
    })
    for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]!)
  }
  return { scene, roots, nodes }
}

const required = ['hips', 'spine', 'head']
const parents = new Map<string, string | null>([
  ['hips', null],
  ['spine', 'hips'],
  ['chest', 'spine'],
  ['upperChest', 'chest'],
  ['neck', 'upperChest'],
  ['head', 'neck'],
  ['jaw', 'head'],
  ['leftEye', 'head'],
  ['rightEye', 'head'],
])
const needsParent = new Set(['upperChest'])
const oldThumbs = new Map<string, string>()
for (const side of ['left', 'right']) {
  for (const bone of ['UpperLeg', 'LowerLeg', 'Foot', 'UpperArm', 'LowerArm', 'Hand'])
    required.push(side + bone)
  function chain(parent: string, parts: string[], finger = false) {
    for (const [index, part] of parts.entries()) {
      const name = side + part
      parents.set(name, parent)
      if (finger && index > 0) needsParent.add(name)
      parent = name
    }
  }
  chain('hips', ['UpperLeg', 'LowerLeg', 'Foot', 'Toes'])
  chain('upperChest', ['Shoulder', 'UpperArm', 'LowerArm', 'Hand'])
  chain(side + 'Hand', ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal'], true)
  oldThumbs.set(side + 'ThumbProximal', side + 'ThumbMetacarpal')
  oldThumbs.set(side + 'ThumbIntermediate', side + 'ThumbProximal')
  for (const finger of ['Index', 'Middle', 'Ring', 'Little'])
    chain(side + 'Hand', [finger + 'Proximal', finger + 'Intermediate', finger + 'Distal'], true)
}

function bindings(extension: RecordValue, legacy: boolean, nodes: ReadonlyMap<number, AvatarNode>) {
  const raw = record(extension.humanoid, 'humanoid').humanBones
  const sourceBones = new Map<string, number>()
  const humanBones = new Map<string, number>()
  const assigned = new Map<number, string>()
  function assign(original: string, value: unknown) {
    const name = legacy ? (oldThumbs.get(original) ?? original) : original
    check(
      parents.has(name) && !(legacy && original.endsWith('ThumbMetacarpal')),
      'Unknown human bone ' + original,
    )
    check(!humanBones.has(name), 'Duplicate human bone ' + original)
    const id = uint(value, 'humanBones.' + original + '.node')
    check(
      nodes.has(id),
      'Bone ' + original + ' references node ' + id + ' outside the active scene',
    )
    check(!assigned.has(id), 'Multiple human bones on node ' + id + ' including ' + original)
    sourceBones.set(original, id)
    humanBones.set(name, id)
    assigned.set(id, name)
  }
  if (legacy) {
    check(Array.isArray(raw) && raw.length <= parents.size, 'Invalid VRM 0.x bone table')
    for (const row of table(raw, 'humanBones'))
      assign(text(row.bone, 'humanBones[].bone'), row.node)
  } else {
    const bones = record(raw, 'humanBones')
    for (const name in bones) {
      if (!Object.hasOwn(bones, name) || name === 'extensions' || name === 'extras') continue
      assign(name, record(bones[name], 'humanBones.' + name).node)
    }
  }
  for (const key of legacy ? [...required, 'chest', 'neck'] : required)
    check(humanBones.has(key), 'Missing required VRM human bone ' + key)
  // Report missing anatomical prerequisites before any downstream hierarchy errors.
  for (const bone of needsParent) {
    if (!humanBones.has(bone)) continue
    const parent = parents.get(bone)!
    check(humanBones.has(parent), bone + ' requires ' + parent)
  }

  const nearest = new Map<number, string | null>()
  const nonPositive = new Set<number>()
  for (const node of nodes.values()) {
    const { id, parent, rotation, scale } = node
    const ancestor = parent === null ? null : nearest.get(parent)!
    if (scale.some((s) => Math.fround(s) <= 0) || (parent !== null && nonPositive.has(parent)))
      nonPositive.add(id)
    const bone = assigned.get(id)
    nearest.set(id, bone ?? ancestor)
    if (!bone) continue
    check(!nonPositive.has(id), 'Expected positive scale on the path to ' + bone + ' at node ' + id)
    if (legacy) {
      check(
        scale.every((s) => Math.abs(s - 1) <= 1e-5) &&
          Math.hypot(rotation[0], rotation[1], rotation[2]) <= 1e-5,
        'Expected identity rotation and unit scale for VRM 0.x bone ' + bone,
      )
    }
    let expected = parents.get(bone)!
    // An unassigned optional torso bone may be skipped. An assigned bone
    // on the other side of the body may not be skipped as a helper.
    while (expected && !humanBones.has(expected)) expected = parents.get(expected)!
    check(
      ancestor === expected,
      'Wrong humanoid parent for ' +
        bone +
        ' at node ' +
        id +
        ', expected ' +
        (expected ?? 'no human bone') +
        ', found ' +
        (ancestor ?? 'none'),
    )
  }
  return { humanBones, sourceBones }
}

/** Inspect the source hierarchy without applying a facing correction or retargeting. */
export function readAvatar(root: RecordValue): Avatar {
  check(record(root.asset, 'asset').version === '2.0', 'Expected glTF 2.0')
  const extensions = record(root.extensions, 'extensions')
  const legacy = Object.hasOwn(extensions, 'VRM')
  check(legacy !== Object.hasOwn(extensions, 'VRMC_vrm'), 'Expected exactly one VRM generation')
  const key = legacy ? 'VRM' : 'VRMC_vrm'
  check(
    Array.isArray(root.extensionsUsed) && root.extensionsUsed.includes(key),
    'Missing ' + key + ' in extensionsUsed',
  )
  const extension = record(extensions[key], key)
  const specVersion = text(extension.specVersion, key + '.specVersion')
  check(
    legacy ? /^0\.\d+$/.test(specVersion) : specVersion === '1.0',
    'Unsupported ' + key + ' version ' + specVersion,
  )
  const details = metadata(root, extension, legacy)
  const scene = activeScene(root)
  return {
    version: legacy ? '0.x' : '1.0',
    specVersion,
    front: legacy ? '-Z' : '+Z',
    ...details,
    ...scene,
    ...bindings(extension, legacy, scene.nodes),
  }
}
