import { readPmx } from '../formats/pmx'
import type { PmxText } from '../formats/pmx/reader'
import { modelName } from '../formats/pmx/names'
import type { Value } from './workspace'

const morphTypes = [
  'Group',
  'Vertex',
  'Bone',
  'UV',
  'UV 1',
  'UV 2',
  'UV 3',
  'UV 4',
  'Material',
  'Flip',
  'Impulse',
]
const weights = ['BDEF1', 'BDEF2', 'BDEF4', 'SDEF', 'QDEF']
const jointTypes = ['Spring 6DOF', '6DOF', 'Point to point', 'Cone twist', 'Slider', 'Hinge']

interface RecordName {
  name: PmxText
  nameEn: PmxText
  offset: number
  length: number
}

function group<T extends RecordName>(
  label: string,
  records: readonly T[],
  describe: (record: T) => string,
) {
  return {
    label,
    entries: records.map((v, id) => ({
      id,
      offset: v.offset,
      length: v.length,
      name: v.name.value,
      english: v.nameEn.value,
      detail: describe(v),
    })),
  }
}

export function pmxAsset(bytes: Uint8Array) {
  const model = readPmx(bytes)
  const counts = [0, 0, 0, 0, 0]
  for (const kind of model.deforms) counts[kind] = counts[kind]! + 1
  const groups = [
    group('Bones', model.bones, (b) =>
      [
        b.parent === -1 ? 'Root' : 'Parent ' + b.parent,
        'Position ' + b.position.join(' / '),
        'Layer ' + b.layer,
        b.afterPhysics ? 'After physics' : 'Before physics',
        ...(b.append ? ['Inherit ' + b.append.parent + ' × ' + b.append.weight] : []),
        ...(b.ik ? ['IK target ' + b.ik.target + ' · Links ' + b.ik.links.length] : []),
      ].join(' · '),
    ),
    group('Materials', model.materials, (m) =>
      [
        'First index ' + m.firstIndex,
        m.indexCount / 3 + ' triangles',
        'Texture ' + m.textureIndex,
        'Sphere ' + m.sphereTextureIndex,
        (m.sharedToon ? 'Shared toon ' : 'Toon ') + m.toonIndex,
      ].join(' · '),
    ),
    group(
      'Morphs',
      model.morphs,
      (m) => morphTypes[m.type] + ' · Panel ' + m.panel + ' · Entries ' + m.entries.length,
    ),
    group(
      'Display frames',
      model.displays,
      (d) => (d.special ? 'Special' : 'Standard') + ' · Entries ' + d.entries.length,
    ),
    group(
      'Rigid bodies',
      model.rigids,
      (r) =>
        ['Sphere', 'Box', 'Capsule'][r.shape] +
        ' · Bone ' +
        r.bone +
        ' · Group ' +
        r.group +
        ' · Mode ' +
        r.mode,
    ),
    group(
      'Joints',
      model.jointsPhysics,
      (j) => jointTypes[j.type] + ' · Bodies ' + j.a + ' / ' + j.b,
    ),
    group(
      'Soft bodies',
      model.softBodies,
      (s) =>
        (s.shape ? 'Rope' : 'Triangle mesh') +
        ' · Material ' +
        s.material +
        ' · Anchors ' +
        s.anchors.length +
        ' · Pins ' +
        s.pins.length,
    ),
    group(
      'Textures',
      model.textures.map((t) => ({
        name: t,
        nameEn: { ...t, value: '' },
        offset: t.offset,
        length: t.length + 4,
      })),
      () => 'Source path',
    ),
  ]
  return {
    format: 'pmx' as const,
    version: 'PMX ' + model.version,
    pmx: {
      groups,
      faces: model.indices.length / 3,
      opaque: model.extraGlobals.length + model.tail.length,
    },
    fields: (['name', 'nameEn'] as const).map((id) => ({
      id,
      label: id === 'name' ? 'Model name' : 'English model name',
      value: model[id].value,
      offset: model[id].offset,
    })),
    sections: [
      model.encoding.toUpperCase(),
      model.vertexCount.toLocaleString('en-US') + ' vertices',
      (model.indices.length / 3).toLocaleString('en-US') + ' triangles',
      'Extra UV ' + model.extraUV.length,
      ...counts.flatMap((count, i) => (count ? [weights[i] + ' ' + count] : [])),
      ...(model.extraGlobals.length ? ['Extra header ' + model.extraGlobals.length + ' B'] : []),
      ...(model.tail.length ? ['Opaque tail ' + model.tail.length + ' B'] : []),
    ],
  }
}

export function nameEdits(values: ReadonlyMap<string, Value>) {
  return new Map(Array.from(values, ([key, value]) => [key, modelName(value)]))
}

export type ModelOverview = ReturnType<typeof pmxAsset>['pmx']
