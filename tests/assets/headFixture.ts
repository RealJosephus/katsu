import { words } from './archive'
import { controllerScript, faceController } from './faceFixture'
import { installMaterial, paintId } from './materialFixture'
import { characterList, textAssets } from './patternFixture'
import { gameObjectType } from './prefabFixture'
import { assembleScene, floats, label, pointer, sceneRecords, wing } from './sceneFixture'
import { bundleDirectory } from './textureFixture'

function animation(count: number, offset: number) {
  const tracks = [words(count)]
  for (let i = 0; i < count; i++) {
    const name = Buffer.from('joint' + i)
    tracks.push(Buffer.of(name.length), name, words(25))
    for (let k = 0; k < 25; k++) tracks.push(words(k), floats(offset + k, i, 0, 0, 0, 0, 1, 1, 1))
  }
  return Buffer.concat(tracks)
}

export function headMasks() {
  const rows = Array.from({ length: 89 }, (_, i) => {
    const joint = i % 59
    return [i % 52, 'joint' + joint, 1, Number(joint < 54), 0, 0, 0, 0, 0, 0, 0].join('\t')
  })
  return characterList('cf_customhead', Buffer.from(rows.join('\r\n')))
}

export function selection(id: 200 | 201) {
  const suffix = id === 200 ? '02' : '03'
  return {
    id,
    prefab: { name: 'p_cf_head_' + suffix, archive: 'chara/bo_head_50.unity3d' },
    shape: 'cf_anmShapeHead_' + suffix,
  }
}

export function headPose() {
  const node = (name: string, parent: number) => ({
    name,
    parent,
    local: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
  })
  return [
    node('cf_j_hips', -1),
    node('p_cf_head_bone', 0),
    node('cf_J_N_FaceRoot', 1),
    ...Array.from({ length: 59 }, (_, i) => node('joint' + (58 - i), 2)),
    node('hair', 2),
    node('socket', 62),
  ]
}

// Each exported root owns a controller and three expression targets.
// Both subtrees use exactly the same joint names and the same two meshes.
export function headFixture(
  fault?:
    | 'target'
    | 'ambiguous'
    | 'root'
    | 'animation'
    | 'tracks'
    | 'duplicate'
    | 'missing'
    | 'file'
    | 'empty'
    | 'foreignBone'
    | 'outsideBone'
    | 'badSlot'
    | 'casting'
    | 'receive',
  archive?: { name: string; material: string },
) {
  const scene = sceneRecords(true)
  const { classes } = scene
  classes[0] = gameObjectType()
  const script = controllerScript('FaceBlendShape')
  scene.objects = [
    { id: 115n, index: classes.push(script.type) - 1, data: script.data },
    { id: 43n, index: 3, data: wing(true) },
    { id: 44n, index: 3, data: wing(false) },
  ]
  const entries: [string, bigint][] = []
  const clips = textAssets([
    ['cf_anmShapeHead_02', animation(fault === 'tracks' ? 95 : 94, 2)],
    ['cf_anmShapeHead_03', animation(95, 3)],
  ])
  const clipType = classes.push(clips.type) - 1
  const ctrlType = classes.push(faceController().type) - 1
  for (const id of [201, 200] as const) {
    const { prefab, shape } = selection(id)
    const root = BigInt(id) * 1000n
    const clip = clips.objects[id - 200]!
    entries.push(
      ['heads/' + prefab.name + '.prefab', root],
      [
        'heads/' + shape.toLowerCase() + '.bytes',
        fault === 'animation' && id === 200 ? 2n : clip.id,
      ],
    )
    const foreign = fault === 'target' && id === 200
    const ctrl = faceController(undefined, root, foreign ? 201001n : root + 1n)
    scene.objects.push(
      { id: clip.id, index: clipType, data: clip.data },
      { id: root + 400n, index: ctrlType, data: ctrl.data },
    )
    const duplicate = fault === 'ambiguous' && id === 200
    if (duplicate) scene.objects.push({ id: root + 401n, index: ctrlType, data: ctrl.data })
    const error = id === 200 ? fault : undefined
    const base = root + 100n
    const skeleton = base + 60n
    const joints = Array.from({ length: 59 }, (_, i) => base + 1n + BigInt(i))
    const meshes = [base + 61n, base + 62n, base + 63n]
    function node(
      object: bigint,
      transform: bigint,
      name: string,
      parent: bigint,
      children: bigint[] = [],
      extra: bigint[] = [],
    ) {
      const components = [transform, ...extra].map(pointer)
      scene.objects.push(
        {
          id: object,
          index: 0,
          data: Buffer.concat([
            words(components.length),
            ...components,
            words(0),
            label(name),
            words(1),
          ]),
        },
        {
          id: transform,
          index: 1,
          data: Buffer.concat([
            pointer(object),
            floats(
              0,
              0,
              parent === skeleton || transform === skeleton ? (id === 200 ? 0.25 : 0.75) : 0,
              1,
              1,
              1,
              0,
              0,
              0,
              1,
            ),
            words(children.length),
            ...children.map(pointer),
            pointer(parent),
          ]),
        },
      )
    }
    node(
      root,
      base,
      error === 'root' ? 'Other' : prefab.name,
      0n,
      [skeleton, ...meshes],
      duplicate ? [root + 400n, root + 401n] : [root + 400n],
    )
    node(root + 60n, skeleton, 'cf_J_N_FaceRoot', base, joints)
    for (const [i, joint] of joints.entries()) {
      let name = 'joint' + i
      if (i === 58 && error === 'duplicate') name = 'joint0'
      if (i === 58 && error === 'missing') name = 'extra'
      node(root + 500n + BigInt(i), joint, name, skeleton)
    }
    for (const [i, transform] of meshes.entries()) {
      const object = root + 1n + BigInt(i)
      const renderer = object + 200n
      node(object, transform, 'skin' + i, base, [], [renderer])
      const link = pointer(error === 'empty' ? 0n : -9007199254740995n)
      link.writeInt32LE(error === 'file' ? 2 : 1)
      let first = joints[i]!
      if (error === 'foreignBone') first = 201101n
      if (error === 'outsideBone') first = meshes[0]!
      if (error === 'badSlot') first = 0n
      scene.objects.push({
        id: renderer,
        index: 2,
        data: Buffer.concat([
          Buffer.of(1, error === 'casting' ? 4 : i, error === 'receive' ? 2 : Number(i !== 1), 0),
          pointer(object),
          pointer(i === 1 ? 44n : 43n),
          words(2),
          pointer(first),
          pointer(joints[0]!),
          words(1),
          link,
          words(0),
          pointer(skeleton),
        ]),
      })
    }
  }
  const directory = bundleDirectory(entries)
  scene.objects.push({ id: 142n, index: classes.push(directory.type) - 1, data: directory.data })
  return assembleScene(scene, [], [archive?.material ?? 'archive:/shared/eyes'], archive?.name)
    .bundle
}

// The material file contains a decoy with the exact same PathID and name as
// the external texture. A global or name-based lookup would bind the red one.
export function headSurfaceFixture(fault?: 'owner' | 'shader' | 'missing' | 'class' | 'texture') {
  const cab = (key: string) => 'CAB-' + key.repeat(32)
  const link = (a: string, b = a) => ('archive:/' + cab(a) + '/' + cab(b)).toLowerCase()
  const head = headFixture(undefined, {
    name: cab('A'),
    material: link('B', fault === 'owner' ? 'A' : 'B'),
  })
  const materials = sceneRecords()
  materials.objects = materials.objects.filter((o) => o.id === 21n)
  installMaterial(materials, {
    textureFile: 1,
    spareTexture: fault === 'missing' ? 999n : paintId,
    shader: fault === 'shader' ? 0n : 48n,
  })
  materials.objects[0]!.id = -9007199254740995n
  const textures = sceneRecords()
  installMaterial(textures, {
    image: {
      width: 4,
      height: 4,
      format: 10,
      count: 1,
      pixels: Buffer.of(224, 7, 0, 0, 0, 0, 0, 0),
    },
  })
  textures.objects = textures.objects.filter((o) => o.id === (fault === 'class' ? 21n : paintId))
  textures.objects[0]!.id = paintId
  return {
    head,
    materials: assembleScene(materials, [], [link('C')], cab('B')).bundle,
    textures: assembleScene(textures, [], [], cab(fault === 'texture' ? 'D' : 'C')).bundle,
  }
}
