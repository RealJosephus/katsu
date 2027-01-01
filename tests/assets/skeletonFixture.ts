import { words } from './archive'
import { gameObjectType } from './prefabFixture'
import { assembleScene, floats, label, pointer, sceneRecords } from './sceneFixture'
import { bundleDirectory } from './textureFixture'

export function skeletonFixture(fault?: 'ambiguous' | 'missing' | 'wrongRoot') {
  const scene = sceneRecords()
  scene.classes[0] = gameObjectType()
  scene.objects = []
  const exports: [string, bigint][] = []
  const nodes: { name: string; parent: number; children: number[] }[] = []
  const object = (i: number) => BigInt(100 + i)
  const transform = (i: number) => BigInt(500 + i)
  function add(name: string, parent = -1) {
    const index = nodes.length
    if (parent < 0) exports.push(['base/' + name + '.prefab', object(index)])
    else nodes[parent]!.children.push(index)
    nodes.push({ name, parent, children: [] })
    return index
  }
  // Serialize the head first and place identically named control targets
  // outside the body registration branch.
  const head = add('p_cf_head_bone')
  const face = add(fault === 'missing' ? 'other' : 'cf_J_N_FaceRoot', head)
  for (let i = 0; i < 59; i++) add('joint' + i, face)
  const body = add('p_cf_body_bone')
  const controls = add('cf_t_root', body)
  add('cf_s_head', controls)
  add('cf_j_hips', controls)
  const joints = add('cf_j_root', body)
  const hips = add('cf_j_hips', add('cf_n_height', joints))
  const spine = add('cf_j_spine03', add('cf_j_spine02', add('cf_j_spine01', hips)))
  const neck = add('cf_j_neck', spine)
  const skull = add('cf_j_head', neck)
  add('cf_s_head', skull)
  if (fault === 'ambiguous') add('cf_s_head', skull)
  add('cf_j_tang_01', skull)
  const tongue = add('p_tang2')
  add('cf_j_tang_01', tongue)
  if (fault === 'wrongRoot') nodes[tongue]!.name = 'other'
  for (const [i, { name, parent, children }] of nodes.entries()) {
    scene.objects.push(
      {
        id: object(i),
        index: 0,
        data: Buffer.concat([words(1), pointer(transform(i)), words(0), label(name), words(1)]),
      },
      {
        id: transform(i),
        index: 1,
        data: Buffer.concat([
          pointer(object(i)),
          floats(i / 128, 0, 0, 1, 1, 1, 0, 0, 0, 1),
          words(children.length),
          ...children.map((j) => pointer(transform(j))),
          pointer(parent < 0 ? 0n : transform(parent)),
        ]),
      },
    )
  }
  const directory = bundleDirectory(exports)
  scene.objects.push({
    id: 900n,
    index: scene.classes.push(directory.type) - 1,
    data: directory.data,
  })
  return assembleScene(scene, []).bundle
}
