import { words } from './archive'
import { installMaterial, paintId } from './materialFixture'
import { meshFixture } from './meshFixture'
import { gameObjectType } from './prefabFixture'
import { assembleScene, floats, label, pointer, sceneRecords } from './sceneFixture'
import { bundleDirectory } from './textureFixture'

/** A body export with its own skinned tongue, eight bind poses and a
 * same-named joint outside the palette. The two exports have distinct IDs. */
export function bodyTongueFixture(fault?: 'branch' | 'duplicate' | 'detached' | 'shape') {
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
    const socket = add('cf_s_head', add('cf_j_root', root))
    const joint = add('cf_j_tang_01', socket)
    const outside = add('cf_j_tang_01', root)
    const bones = [joint, ...Array.from({ length: 7 }, (_, i) => add('tip' + i, joint))]
    if (fault === 'duplicate') bones[5] = joint
    if (fault === 'detached') bones[6] = outside
    const skin = add('o_tang', add(fault === 'branch' ? 'other' : 'n_tang', add('cf_o_root', root)))
    const renderer = base + 200n
    const transform = (i: number) => base + 100n + BigInt(i)
    for (const [i, n] of nodes.entries()) {
      const object = base + BigInt(i)
      const components = i === skin ? [transform(i), renderer] : [transform(i)]
      scene.objects.push(
        {
          id: object,
          index: 0,
          data: Buffer.concat([
            words(components.length),
            ...components.map(pointer),
            words(10),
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
  return assembleScene(scene, [], [], 'CAB-' + 'b'.repeat(32)).bundle
}
