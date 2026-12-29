import { expect, test } from 'vitest'
import { readVrmScene, vrmTransfers } from '../../src/scene/vrm'
import { createPose } from '../../src/scene/pose'
import { kite } from '../formats/vrm/kite'

test.each([false, true])(
  'keeps native axes and per-node target weights across transfer (legacy %s)',
  (legacy) => {
    const sample = kite(legacy)
    const second = sample.append('Copy', undefined, undefined, false)
    sample.active.nodes.push(second)
    sample.nodes[second] = { mesh: 0, skin: 0 }
    const bytes = sample.bytes()
    const original = bytes.slice()
    const scene = readVrmScene(bytes)
    const transfer = vrmTransfers(scene)
    expect(new Set(transfer).size).toBe(transfer.length)
    const { parts, avatar } = structuredClone(scene, { transfer })
    expect(scene.parts[0]!.mesh.positions.byteLength).toBe(0)
    expect(bytes).toEqual(original)
    expect(avatar.front).toBe(legacy ? '-Z' : '+Z')
    expect(parts.map((p) => [p.rig.rendererId, p.primitive, p.rig.materials[0]])).toEqual([
      [BigInt(sample.extra), 0, 0n],
      [BigInt(sample.extra), 1, 1n],
      [BigInt(second), 0, 0n],
      [BigInt(second), 1, 1n],
    ])
    expect(parts[0]!.mesh.positions).toBe(parts[2]!.mesh.positions)
    expect(parts[0]!.mesh.inverseBind[29]).toBeCloseTo(-1.2)
    const pose = createPose({ parts })
    expect(pose.frames().map((f) => f.delta?.[5])).toEqual([0.5, 0.5, 0.25, 0.25])
    const base = pose.frames()
    pose.weight(1, 0, 0.375)
    expect(pose.frames().map((f) => f.delta?.[5])).toEqual([0.375, 0.375, 0.25, 0.25])
    expect(pose.frames()[2]).toBe(base[2])
    pose.rotate(BigInt(sample.id('hips')), [0, 0, 90])
    const bent = pose.frames()
    for (const f of bent) {
      expect(f.world[1]).toBeCloseTo(1)
      expect(f.world[28]).toBeCloseTo(-0.2)
      expect(f.world[29]).toBeCloseTo(1)
    }
    pose.reset()
    for (const [i, f] of pose.frames().entries()) {
      expect(f.world).toBe(base[i]!.world)
      expect(f.delta).toEqual(base[i]!.delta)
    }
  },
)

test('applies the rigid transform once and ignores mesh-node transforms for skinning', () => {
  const sample = kite()
  sample.node.translation = [3, 4, 5]
  delete sample.skin.inverseBindMatrices
  const skinned = readVrmScene(sample.bytes()).parts[0]!
  expect(skinned.rig.world.slice(12, 15)).toEqual(Float32Array.of(0, 1, 0))
  expect(skinned.mesh.inverseBind.slice(28, 32)).toEqual(Float32Array.of(0, 0, 0, 1))
  delete sample.node.skin
  const rigid = readVrmScene(sample.bytes()).parts[0]!
  expect(rigid.rig.bones).toEqual([BigInt(sample.extra)])
  expect(rigid.rig.world.slice(12, 15)).toEqual(Float32Array.of(3, 4, 5))
  expect([...rigid.mesh.weights]).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])
})

test.each([
  [5, [0, 1, 2, 2, 1, 3]],
  [6, [0, 1, 2, 0, 2, 3]],
] as const)('expands unindexed topology %s in winding order', (mode, expected) => {
  const sample = kite()
  const p = sample.primitives[0]!
  delete p.indices
  p.mode = mode
  expect([...readVrmScene(sample.bytes()).parts[0]!.mesh.indices]).toEqual(expected)
})

type Sample = ReturnType<typeof kite>
const invalid: [string, (s: Sample) => void, RegExp][] = [
  [
    'skin root',
    (s) => {
      s.skin.skeleton = s.extra
    },
    /skeleton/,
  ],
  [
    'joint table',
    (s) => {
      s.skin.joints = [s.other, s.id('hips')]
    },
    /active scene/,
  ],
  [
    'duplicate joint',
    (s) => {
      s.skin.joints = [1, 1]
    },
    /Duplicate/,
  ],
  [
    'inverse bind',
    (s) => {
      s.accessors[5]!.count = 1
    },
    /Missing inverse bind/,
  ],
  [
    'affine row',
    (s) => {
      s.binary[Number(s.views[5]!.byteOffset) + 12] = 1
    },
    /affine/,
  ],
  [
    'non-unit weights',
    (s) => {
      s.binary[Number(s.views[3]!.byteOffset)] = 254
    },
    /weight sum/,
  ],
  [
    'joint index',
    (s) => {
      s.binary[Number(s.views[2]!.byteOffset)] = 2
    },
    /Joint index/,
  ],
  [
    'triangle index',
    (s) => {
      s.binary[Number(s.views[6]!.byteOffset)] = 4
    },
    /vertex index/,
  ],
  [
    'target count',
    (s) => {
      delete s.primitives[1]!.targets
    },
    /Inconsistent/,
  ],
  [
    'instance weights',
    (s) => {
      s.node.weights = [1, 2]
    },
    /Invalid weights/,
  ],
  [
    'material slot',
    (s) => {
      s.primitives[1]!.material = 3
    },
    /material/,
  ],
  [
    'topology',
    (s) => {
      s.primitives[0]!.mode = 1
    },
    /triangle topology/,
  ],
  [
    'required extension',
    (s) => {
      s.root.extensionsRequired = ['UNSUPPORTED']
    },
    /Unsupported required extension/,
  ],
  [
    'missing normals',
    (s) => {
      s.primitives[0]!.attributes = { POSITION: 0 }
    },
    /normals/,
  ],
  [
    'extra influences',
    (s) => {
      s.primitives[0]!.attributes = {
        POSITION: 0,
        NORMAL: 1,
        JOINTS_0: 2,
        WEIGHTS_0: 3,
        JOINTS_1: 2,
        WEIGHTS_1: 3,
      }
    },
    /extra joint set/,
  ],
]
test.each(invalid)('rejects invalid or unsupported %s before drawing', (_, change, message) => {
  const sample = kite()
  change(sample)
  expect(() => readVrmScene(sample.bytes())).toThrow(message)
})
