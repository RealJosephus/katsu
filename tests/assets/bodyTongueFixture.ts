import { words } from './archive'
import { installMaterial, paintId } from './materialFixture'
import { meshFixture } from './meshFixture'
import { gameObjectType } from './prefabFixture'
import { assembleScene, floats, label, pointer, sceneRecords } from './sceneFixture'
import { bundleDirectory } from './textureFixture'

const materialCab = 'CAB-' + 'e'.repeat(32)

/** Reuse the local material and image IDs and names, with red pixels
 * in the external file and green pixels in the prefab. */
export function bodyMaterialFixture() {
  const scene = sceneRecords()
  scene.objects = scene.objects.filter((o) => o.id === 21n)
  installMaterial(scene, { spareTexture: paintId, queue: 2350 })
  return assembleScene(scene, [], [], materialCab).bundle
}

/** A body export with its own skinned tongue, eight bind poses and a
 * same-named joint outside the palette. The two exports have distinct IDs. */
export function bodyTongueFixture(
  fault?: 'branch' | 'duplicate' | 'detached' | 'shape' | 'caster',
  body = false,
) {
  const scene = sceneRecords(true)
  scene.classes[0] = gameObjectType()
  scene.objects = scene.objects.filter((o) => o.id === 21n)
  installMaterial(scene, {
    spareTexture: paintId,
    image: {
      width: 4,
      height: 4,
      format: 10,
      count: 1,
      pixels: Buffer.of(224, 7, 0, 0, 0, 0, 0, 0),
    },
  })
  const m = meshFixture({ colors: false })
  const mesh = Buffer.concat([
    label('o_tang'),
    m.bytes.subarray(m.submesh - 4, m.shapes),
    ...(fault === 'shape' ? [m.bytes.subarray(m.shapes, m.full + 16)] : [words(0, 0, 0, 0)]),
    words(8),
    ...Array.from({ length: 4 }, () => m.bytes.subarray(m.matrices, m.matrices + 128)),
    m.bytes.subarray(m.matrices + 128),
  ])
  scene.objects.push({ id: 43n, index: 3, data: mesh })
  if (body) {
    for (const [index, name] of ['o_body_a', 'o_shadowcaster_cm'].entries()) {
      const data = Buffer.concat([
        label(name),
        words(1, 0, 6, 0, 0, 5),
        m.bytes.subarray(m.submesh + 20, m.submesh + 44),
        words(0, 0, 0, 0, 2),
        m.bytes.subarray(m.matrices),
      ])
      scene.objects.push({ id: 44n + BigInt(index), index: 3, data })
    }
  }
  const entries: [string, bigint][] = []
  for (const [sex, name] of ['p_cm_body_00', 'p_cf_body_00'].entries()) {
    const base = BigInt(1000 + sex * 1000)
    const nodes: { name: string; parent: number; children: number[] }[] = []
    function add(name: string, parent: number) {
      const i = nodes.length
      if (parent >= 0) nodes[parent]!.children.push(i)
      nodes.push({ name, parent, children: [] })
      return i
    }
    const root = add(name, -1)
    entries.push(['body/' + name + '.prefab', base])
    const joints = add('cf_j_root', root)
    const socket = add('cf_s_head', joints)
    const joint = add('cf_j_tang_01', socket)
    const outside = add('cf_j_tang_01', root)
    const bones = [joint, ...Array.from({ length: 7 }, (_, i) => add('tip' + i, joint))]
    if (fault === 'duplicate') bones[5] = joint
    if (fault === 'detached') bones[6] = outside
    const objects = add('cf_o_root', root)
    const skin = add('o_tang', add(fault === 'branch' ? 'other' : 'n_tang', objects))
    const renderer = base + 200n
    const transform = (i: number) => base + 100n + BigInt(i)
    const renderers = new Map([[skin, renderer]])
    let caster: number | undefined
    if (body && sex === 0) {
      const main = add('o_body_a', add('n_cm_body', objects))
      caster = add('o_shadowcaster_cm', fault === 'caster' ? objects : main)
      for (const [j, node] of [main, caster].entries()) {
        const id = renderer + 1n + BigInt(j)
        const material = pointer(21n)
        if (j === 0) material.writeInt32LE(1)
        renderers.set(node, id)
        scene.objects.push({
          id,
          index: 2,
          data: Buffer.concat([
            Buffer.of(1, j ? 3 : 1, j ? 0 : 1, 0),
            pointer(base + BigInt(node)),
            pointer(44n + BigInt(j)),
            words(3),
            ...[socket, joint, joints].map((k) => pointer(transform(k))),
            words(1),
            material,
            words(0),
            pointer(transform(socket)),
          ]),
        })
      }
    }
    for (const [i, n] of nodes.entries()) {
      const object = base + BigInt(i)
      const components = [transform(i)]
      if (renderers.has(i)) components.push(renderers.get(i)!)
      scene.objects.push(
        {
          id: object,
          index: 0,
          data: Buffer.concat([
            words(components.length),
            ...components.map(pointer),
            words(i === caster ? 11 : 10),
            label(n.name),
            words(1),
          ]),
        },
        {
          id: transform(i),
          index: 1,
          data: Buffer.concat([
            pointer(object),
            floats(0, 0, 0, 1, 1, 1, 0, 0, 0, 1),
            words(n.children.length),
            ...n.children.map((j) => pointer(transform(j))),
            pointer(n.parent < 0 ? 0n : transform(n.parent)),
          ]),
        },
      )
    }
    scene.objects.push({
      id: renderer,
      index: 2,
      data: Buffer.concat([
        Buffer.of(1, 1, 1, 0),
        pointer(base + BigInt(skin)),
        pointer(43n),
        words(bones.length),
        ...bones.map((i) => pointer(transform(i))),
        words(1),
        pointer(21n),
        words(0),
        pointer(transform(joint)),
      ]),
    })
  }
  const directory = bundleDirectory(entries)
  scene.objects.push({
    id: 900n,
    index: scene.classes.push(directory.type) - 1,
    data: directory.data,
  })
  const path = materialCab.toLowerCase()
  return assembleScene(
    scene,
    [],
    body ? ['archive:/' + path + '/' + path] : [],
    'CAB-' + 'b'.repeat(32),
  ).bundle
}
