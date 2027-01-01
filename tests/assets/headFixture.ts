import { words } from './archive'
import { controllerScript, faceController } from './faceFixture'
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

// Each exported root owns a controller and three expression targets.
// Both subtrees use exactly the same joint names and the same two meshes.
export function headFixture(
  fault?: 'target' | 'ambiguous' | 'root' | 'animation' | 'tracks' | 'duplicate' | 'missing',
) {
  const scene = sceneRecords()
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
    const children = Array.from({ length: 59 }, (_, i) => pointer(root + 101n + BigInt(i)))
    for (let i = 0; i <= 59; i++) {
      const object = root + BigInt(i),
        transform = object + 100n
      const components = [pointer(transform)]
      let name = i ? 'joint' + (i - 1) : prefab.name
      if (!i) {
        components.push(pointer(root + 400n))
        if (duplicate) components.push(pointer(root + 401n))
        if (fault === 'root' && id === 200) name = 'Other'
      } else if (i <= 3) {
        components.push(pointer(object + 200n))
        scene.objects.push({
          id: object + 200n,
          index: 2,
          data: Buffer.concat([
            words(1),
            pointer(object),
            pointer(i === 2 ? 44n : 43n),
            words(0, 0, 0),
            pointer(0n),
          ]),
        })
      }
      if (id === 200 && i === 59) {
        if (fault === 'duplicate') name = 'joint0'
        if (fault === 'missing') name = 'extra'
      }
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
            floats(0, 0, 0, 1, 1, 1, 0, 0, 0, 1),
            ...(i
              ? [words(0), pointer(root + 100n)]
              : [words(children.length), ...children, pointer(0n)]),
          ]),
        },
      )
    }
  }
  const directory = bundleDirectory(entries)
  scene.objects.push({ id: 142n, index: classes.push(directory.type) - 1, data: directory.data })
  return assembleScene(scene).bundle
}
