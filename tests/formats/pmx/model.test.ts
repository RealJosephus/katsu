import { expect, test } from 'vitest'
import { readPmx } from '../../../src/formats/pmx'
import { renameModel, verifyModel } from '../../../src/formats/pmx/names'
import { fin } from './fin'

test.each([true, false])(
  'keeps the original encoding and both model names independent (legacy %s)',
  (legacy) => {
    const { bytes } = fin({ legacy })
    const model = readPmx(bytes)
    expect(model.encoding).toBe(legacy ? 'utf-16le' : 'utf-8')
    expect(model.order).toEqual([1, 0])
    expect(model.tail).toEqual({ offset: bytes.length, length: 0 })
    expect(model.rigids[0]).toMatchObject({ shape: 0, bone: -1, mask: 32768, mass: 2, mode: 0 })
    expect(model.jointsPhysics[0]).toMatchObject({
      type: legacy ? 0 : 5,
      a: 0,
      b: 1,
      rotationSpring: [5.25, 5.5, 5.75],
    })
    expect(renameModel(bytes, new Map())).toEqual(new Uint8Array(bytes))
    const changes = new Map([
      ['name', 'Fin ♆'],
      ['nameEn', '🌊 Wave'],
    ])
    const result = renameModel(bytes, changes)
    verifyModel(bytes, result, changes)
    const saved = readPmx(result)
    expect(saved.nameEn.value).toBe('🌊 Wave')
    expect(result.slice(saved.comment.offset)).toEqual(
      new Uint8Array(bytes.subarray(model.comment.offset)),
    )
    const original = new Map([
      ['name', 'Fin'],
      ['nameEn', 'Fin EN'],
    ])
    const restored = renameModel(result, original)
    verifyModel(result, restored, original)
    expect(restored).toEqual(new Uint8Array(bytes))
    expect(() => verifyModel(bytes, bytes, changes)).toThrow('Wrong PMX')
    const corrupt = result.slice()
    corrupt[saved.materials[0]!.diffuseOffset] = 1
    expect(() => verifyModel(bytes, corrupt, changes)).toThrow('PMX body')
    expect(() => renameModel(bytes, new Map([['name', '\ud800']]))).toThrow('Unicode')
  },
)

test('distinguishes solver integers from float stiffness and resolves mixed-width anchors', () => {
  const { bytes, physics } = fin()
  const model = readPmx(bytes)
  expect(model.softBodies[0]).toMatchObject({
    material: 0,
    group: 4,
    mask: 65280,
    linkDistance: 3,
    clusters: 10,
    aero: 3,
    config: { vcf: 0, ahr: 11 / 32 },
    cluster: { srhr: 12 / 32, ssSplit: 17 / 32 },
    iterations: { velocity: 1, position: 2, drift: 3, cluster: 4 },
    stiffness: { linear: 0.125, angular: 0.5, volume: 0.75 },
    anchors: [{ rigid: 0, vertex: 1, near: true }],
    pins: Uint32Array.of(1, 3),
  })
  for (let end = physics; end < bytes.length; end++)
    expect(() => readPmx(bytes.subarray(0, end))).toThrow(/PMX at byte/)
  for (const type of [0, 1, 2, 3, 4, 5]) {
    const copy = Buffer.from(bytes)
    const joint = model.jointsPhysics[0]!
    copy[joint.nameEn.offset + 4 + joint.nameEn.length] = type
    expect(readPmx(copy).jointsPhysics[0]!.type).toBe(type)
  }
})

test('checks the final references without inventing a first bone or body', () => {
  const { bytes, anchor, impulse, firstVertex } = fin()
  for (const [where, message] of [
    [impulse, /impulse rigid/],
    [anchor, /anchor rigid/],
    [anchor + 2, /soft body vertex/],
    [anchor + 4, /near mode/],
    [bytes.length - 2, /soft body vertex/],
    [firstVertex + 33, /weighted bone/],
  ] as const) {
    const copy = Buffer.from(bytes)
    copy[where] = 9
    expect(() => readPmx(copy)).toThrow(message)
  }
  const empty = readPmx(fin({ empty: true }).bytes)
  expect(empty.vertexCount).toBe(0)
  expect(empty.bones).toHaveLength(2)
  expect(empty.displays[0]!.entries).toHaveLength(2)
})

test('preserves extra header bytes and trailing data and blocks unverified relocation', () => {
  for (const bytes of [
    fin({ opaque: true }).bytes,
    Buffer.concat([fin().bytes, Buffer.from([1, 2, 3])]),
  ]) {
    expect(() => renameModel(bytes, new Map([['name', 'Longer']]))).toThrow('relocate')
    const edits = new Map([['name', 'Net']])
    const copy = renameModel(bytes, edits)
    verifyModel(bytes, copy, edits)
    expect(copy.length).toBe(bytes.length)
    expect(readPmx(copy).name.value).toBe('Net')
  }
})
