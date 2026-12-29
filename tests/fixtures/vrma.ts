import { packGlb } from '../../src/formats/vrma/glb'

interface Node {
  name: string
  translation: number[]
  children?: number[]
}

// Two takes of the same expression, arm gesture and gaze, sharing every accessor.
export function sampleVrma(): Uint8Array<ArrayBuffer> {
  const nodes: Node[] = []
  const humanBones: Record<string, { node: number }> = {}
  function bone(name: string, parent: number | null, x: number, y: number) {
    const node = nodes.push({ name, translation: [x, y, 0] }) - 1
    humanBones[name] = { node }
    if (parent !== null) (nodes[parent]!.children ??= []).push(node)
    return node
  }

  const hips = bone('hips', null, 0, 0.96)
  const spine = bone('spine', hips, 0, 0.13)
  const chest = bone('chest', spine, 0, 0.21)
  const neck = bone('neck', chest, 0, 0.19)
  bone('head', neck, 0, 0.12)
  for (const [side, d] of [
    ['left', 1],
    ['right', -1],
  ] as const) {
    const thigh = bone(side + 'UpperLeg', hips, d * 0.09, -0.02)
    const knee = bone(side + 'LowerLeg', thigh, 0, -0.44)
    bone(side + 'Foot', knee, 0, -0.42)
    const arm = bone(side + 'UpperArm', chest, d * 0.17, 0.12)
    const elbow = bone(side + 'LowerArm', arm, d * 0.29, 0)
    bone(side + 'Hand', elbow, d * 0.25, 0)
  }
  const smile = nodes.push({ name: 'Smile', translation: [0, 0, 0] }) - 1
  const gaze = nodes.push({ name: 'Gaze', translation: [0, 0, 0] }) - 1

  const times = [0, 0.5, 1, 1.5, 2, 2.5, 3]
  const idle = [0, 0, 0, 1]
  const q = Math.SQRT1_2
  const output = [
    times,
    times.flatMap((t) => (t === 0.5 ? [0, 0, -q, q] : idle)),
    times.flatMap((t) => [t === 1.5 ? 1 : 0, 0, 0]),
    times.flatMap((t) => (t === 2.5 ? [0, q, 0, q] : idle)),
  ]
  const binary = new Uint8Array(output.reduce((n, track) => n + 4 * track.length, 0))
  const view = new DataView(binary.buffer)
  let cursor = 0
  const bufferViews = output.map((track) => {
    const byteOffset = cursor
    for (const value of track) {
      view.setFloat32(cursor, value, true)
      cursor += 4
    }
    return { buffer: 0, byteOffset, byteLength: cursor - byteOffset }
  })
  const accessors = [
    { type: 'SCALAR', min: [0], max: [3] },
    { type: 'VEC4' },
    { type: 'VEC3', min: [0, 0, 0], max: [1, 0, 0] },
    { type: 'VEC4' },
  ].map((layout, bufferView) => ({
    ...layout,
    componentType: 5126,
    count: times.length,
    bufferView,
  }))
  const channels = [
    { sampler: 0, target: { node: humanBones.rightUpperArm!.node, path: 'rotation' } },
    { sampler: 1, target: { node: smile, path: 'translation' } },
    { sampler: 2, target: { node: gaze, path: 'rotation' } },
  ]
  const samplers = [1, 2, 3].map((output) => ({ input: 0, output }))
  const json = {
    asset: { version: '2.0', generator: 'Katsu' },
    scene: 0,
    scenes: [{ nodes: [hips, smile, gaze] }],
    nodes,
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: {
      VRMC_vrm_animation: {
        specVersion: '1.0',
        humanoid: { humanBones },
        expressions: { preset: { happy: { node: smile } } },
        lookAt: { node: gaze },
      },
    },
    buffers: [{ byteLength: binary.byteLength }],
    bufferViews,
    accessors,
    animations: ['First take', 'Second take'].map((name) => ({ name, channels, samplers })),
  }
  return packGlb(JSON.stringify(json), binary)
}
