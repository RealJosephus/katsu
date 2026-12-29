import { describe, expect, it } from 'vitest'
import { packGlb, parseGlb } from '../../../src/formats/glb'
import { fixture } from './fixture'
import { readAvatar } from '../../../src/formats/vrm/avatar'

const required = [
  'hips',
  'spine',
  'head',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
]

type Fixture = ReturnType<typeof fixture>

describe('VRM humanoid source hierarchy', () => {
  it('retains the selected scene, unnamed nodes, helpers and metadata without filling permission defaults', () => {
    const f = fixture()
    f.meta.extras = { pinned: 'original' }
    const unused = f.nodes[f.other]!
    unused.mesh = 0
    const node = f.nodes[f.extra]!
    delete node.name
    node.scale = [-1, 2, 3]
    const { root } = parseGlb(packGlb(JSON.stringify(f.root), new Uint8Array(4)))
    const before = structuredClone(root)
    const a = readAvatar(root)
    expect(root).toEqual(before)
    expect(a).toMatchObject({
      version: '1.0',
      specVersion: '1.0',
      front: '+Z',
      scene: 1,
      roots: [f.pivot, f.extra],
      name: 'Second',
      authors: ['A', 'B'],
      meta: f.meta,
      exporterVersion: null,
    })
    expect(a.meta).not.toHaveProperty('commercialUsage')
    expect(a.nodes.size).toBe(f.nodes.length - 1)
    expect(a.nodes.has(f.other)).toBe(false)
    expect(a.nodes.get(f.extra)).toMatchObject({ name: '', scale: [-1, 2, 3], parent: null })
    expect(a.nodes.get(f.rest)).toMatchObject({
      position: [0, 0, 1],
      scale: [1, 1, 1],
      rotation: [0, 0, 0, 1],
    })
    expect([...a.nodes.values()].filter((n) => n.name === 'Roll')).toHaveLength(2)
    expect(a.humanBones.size).toBe(15)
    expect(a.sourceBones).toEqual(a.humanBones)
    const seen = new Set<number>()
    for (const node of a.nodes.values()) {
      if (node.parent !== null) expect(seen.has(node.parent)).toBe(true)
      seen.add(node.id)
    }
  })

  it('keeps 0.x orientation, source thumb names, original credits and the exporter version', () => {
    const f = fixture(true)
    f.extension.exporterVersion = 'Exporter-0.1'
    for (const side of ['left', 'right']) {
      const thumb = f.append(side + 'ThumbProximal', f.id(side + 'Hand'))
      const mid = f.append(side + 'ThumbIntermediate', thumb)
      f.append(side + 'ThumbDistal', mid)
    }
    const a = readAvatar(f.root)
    expect(a).toMatchObject({
      front: '-Z',
      version: '0.x',
      specVersion: '0.0',
      name: 'First',
      authors: ['A, B'],
      exporterVersion: 'Exporter-0.1',
      meta: f.meta,
    })
    expect(a.nodes.get(f.id('leftUpperArm'))!.position[0]).toBe(-0.16)
    for (const side of ['left', 'right']) {
      const first = f.id(side + 'ThumbProximal')
      const second = f.id(side + 'ThumbIntermediate')
      expect(a.sourceBones.get(side + 'ThumbProximal')).toBe(first)
      expect(a.sourceBones.get(side + 'ThumbIntermediate')).toBe(second)
      expect(a.humanBones.get(side + 'ThumbMetacarpal')).toBe(first)
      expect(a.humanBones.get(side + 'ThumbProximal')).toBe(second)
      expect(a.humanBones.get(side + 'ThumbDistal')).toBe(f.id(side + 'ThumbDistal'))
      expect(a.humanBones.has(side + 'ThumbIntermediate')).toBe(false)
    }
  })

  it('handles a single implicit scene, valid finger chains and distinct mesh and skin IDs', () => {
    const f = fixture()
    delete f.root.scene
    f.root.scenes = [f.active]
    f.root.meshes = [{}, {}]
    f.root.skins = [{ joints: [f.id('hips')] }]
    Object.assign(f.nodes[f.extra]!, { mesh: 1, skin: 0 })
    const hand = f.id('rightHand')
    for (const finger of ['Thumb', 'Ring', 'Little', 'Middle', 'Index']) {
      let parent = hand
      const joints =
        finger === 'Thumb'
          ? ['Metacarpal', 'Proximal', 'Distal']
          : ['Proximal', 'Intermediate', 'Distal']
      for (const joint of joints) parent = f.append('right' + finger + joint, parent)
    }
    const a = readAvatar(f.root)
    expect(a.scene).toBe(0)
    expect(a.humanBones.size).toBe(30)
    expect(a.nodes.get(f.extra)).toMatchObject({ mesh: 1, skin: 0 })
  })

  it.each(required)('requires %s in both generations', (key) => {
    const f = fixture()
    delete f.bones[key]
    expect(() => readAvatar(f.root)).toThrow('Missing required VRM human bone ' + key)
    const old = fixture(true)
    old.legacyBones.splice(
      old.legacyBones.findIndex((b) => b.bone === key),
      1,
    )
    expect(() => readAvatar(old.root)).toThrow('Missing required VRM human bone ' + key)
  })
  it.each(['chest', 'neck'])('additionally requires %s in 0.x', (key) => {
    const f = fixture(true)
    f.legacyBones.splice(
      f.legacyBones.findIndex((b) => b.bone === key),
      1,
    )
    expect(() => readAvatar(f.root)).toThrow('Missing required VRM human bone ' + key)
  })

  it('rejects legacy duplicates, mixed thumb conventions and non-identity legacy bone axes', () => {
    const f = fixture(true)
    f.legacyBones.push({ bone: 'hips', node: f.extra })
    expect(() => readAvatar(f.root)).toThrow(/Duplicate human bone/)
    f.legacyBones.pop()
    f.nodes[f.id('head')]!.rotation = [0, 0, 1, 0]
    expect(() => readAvatar(f.root)).toThrow(/identity rotation/)
    delete f.nodes[f.id('head')]!.rotation
    f.append('leftThumbMetacarpal', f.id('leftHand'))
    expect(() => readAvatar(f.root)).toThrow(/Unknown human bone/)
  })

  const errors: [string, (f: Fixture) => void, RegExp][] = [
    ['mixed VRM versions', (f) => (f.extensions.VRM = {}), /exactly one/],
    ['absent VRM', (f) => delete f.extensions.VRMC_vrm, /exactly one/],
    ['wrong version', (f) => (f.extension.specVersion = '1.0-beta'), /Unsupported/],
    ['undeclared extension', (f) => (f.root.extensionsUsed = []), /extensionsUsed/],
    ['empty name', (f) => (f.meta.name = ''), /meta.name/],
    ['no authors', (f) => (f.meta.authors = []), /meta.authors/],
    ['blank author', (f) => (f.meta.authors = ['']), /meta.authors/],
    ['unknown license', (f) => (f.meta.licenseUrl = 'urn:unknown'), /licenseUrl/],
    ['malformed permission', (f) => (f.meta.allowRedistribution = 'false'), /allowRedistribution/],
    ['unknown usage', (f) => (f.meta.commercialUsage = 'all'), /commercialUsage/],
    ['unknown thumbnail', (f) => (f.meta.thumbnailImage = 5), /thumbnailImage/],
    ['invalid active scene', (f) => (f.root.scene = 2), /outside table/],
    ['ambiguous scene', (f) => delete f.root.scene, /Ambiguous/],
    ['duplicate root', (f) => f.active.nodes.push(f.pivot), /non-root/],
    ['non-root in scene', (f) => f.active.nodes.push(f.rest), /non-root/],
    ['cyclic hierarchy', (f) => (f.nodes[f.rest]!.children = [f.pivot]), /Cycle/],
    ['disconnected cycle', (f) => (f.nodes[f.other]!.children = [f.other]), /Cycle/],
    ['multiple parents', (f) => (f.nodes[f.extra]!.children = [f.id('head')]), /multiple parents/],
    ['invalid child', (f) => (f.nodes[f.extra]!.children = [1.5]), /unsigned integer/],
    ['outside active scene', (f) => (f.bones.head = { node: f.other }), /active scene/],
    ['reused node', (f) => (f.bones.jaw = f.bones.head!), /Multiple human bones/],
    [
      'incorrect arm branch',
      (f) => {
        const hand = f.id('leftHand')
        delete f.nodes[f.id('leftLowerArm')]!.children
        f.nodes[f.id('rightHand')]!.children = [hand]
      },
      /Wrong humanoid parent for leftHand/,
    ],
    ['missing chest', (f) => f.append('upperChest', f.id('spine')), /requires chest/],
    [
      'missing thumb base',
      (f) => f.append('leftThumbProximal', f.id('leftHand')),
      /requires leftThumbMetacarpal/,
    ],
    [
      'missing finger joint',
      (f) => f.append('rightRingDistal', f.id('rightHand')),
      /requires rightRingIntermediate/,
    ],
    [
      'legacy thumb name',
      (f) => f.append('rightThumbIntermediate', f.id('rightHand')),
      /Unknown human bone/,
    ],
    ['negative parent scale', (f) => (f.nodes[f.pivot]!.scale = [-1, 1, 1]), /positive scale/],
    ['zero bone scale', (f) => (f.nodes[f.id('hips')]!.scale = [0, 1, 1]), /positive scale/],
    ['non-finite position', (f) => (f.nodes[f.rest]!.translation = [0, Infinity, 0]), /component/],
    ['non-unit quaternion', (f) => (f.nodes[f.rest]!.rotation = [0, 0, 1, 1]), /unit quaternion/],
    ['bad scale size', (f) => (f.nodes[f.rest]!.scale = [1, 1]), /Expected 3/],
    [
      'missing mesh',
      (f) => {
        f.nodes[f.rest]!.skin = 0
        f.root.skins = [{}]
      },
      /without a mesh/,
    ],
    ['invalid mesh index', (f) => (f.nodes[f.rest]!.mesh = 10), /outside table/],
    ['node allocation budget', (f) => (f.nodes.length = 65537), /excessive/],
  ]
  it.each(errors)('rejects %s', (_, edit, reason) => {
    const f = fixture()
    edit(f)
    expect(() => readAvatar(f.root)).toThrow(reason)
  })

  it('walks deep unassigned hierarchies iteratively', () => {
    const f = fixture()
    let node = f.extra
    for (let i = 0; i < 12000; i++) node = f.append('link', node, undefined, false)
    expect(readAvatar(f.root).nodes.get(node)!.parent).toBe(node - 1)
  })
})

describe('affine node matrices', () => {
  it.each([
    [
      [1, 1, 1],
      [0, 0, 0, 1],
    ],
    [
      [1, -1, -1],
      [1, 0, 0, 0],
    ],
    [
      [-1, 1, -1],
      [0, 1, 0, 0],
    ],
    [
      [-1, -1, 1],
      [0, 0, 1, 0],
    ],
  ] as const)(
    'extracts nonuniform scale and half-turn rotations from %j',
    ([x, y, z], rotation) => {
      const f = fixture()
      delete f.nodes[f.extra]!.translation
      f.nodes[f.extra]!.matrix = [x * 2, 0, 0, 0, 0, y * 3, 0, 0, 0, 0, z * 4, 0, 1, 2, 3, 1]
      expect(readAvatar(f.root).nodes.get(f.extra)).toMatchObject({
        position: [1, 2, 3],
        scale: [2, 3, 4],
        rotation,
      })
    },
  )
  it('decomposes a quarter turn on a mirrored non-humanoid attachment and rejects shear', () => {
    const f = fixture()
    const attachment = f.nodes[f.rest]!
    const m = [0, -2, 0, 0, -3, 0, 0, 0, 0, 0, 4, 0, 1, 2, 3, 1]
    attachment.matrix = m
    expect(() => readAvatar(f.root)).toThrow(/Mixed matrix/)
    delete attachment.translation
    const n = readAvatar(f.root).nodes.get(f.rest)!
    expect(n.scale).toEqual([-2, 3, 4])
    expect(n.rotation[2]).toBeCloseTo(Math.SQRT1_2)
    expect(n.rotation[3]).toBeCloseTo(Math.SQRT1_2)
    m[0] = 1
    expect(() => readAvatar(f.root)).toThrow(/shear/)
    m[0] = 0
    m[1] = 0
    expect(() => readAvatar(f.root)).toThrow(/matrix scale/)
    m[3] = 0.5
    expect(() => readAvatar(f.root)).toThrow(/Non-affine/)
  })
})
