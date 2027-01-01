import type { MakerCurves, ShapeBinding } from '../../src/assets/makerCurves'
import { createMakerBoneList } from '../../src/scene/wardrobeBones'
const identity = Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1)

export function makerShapeFixture() {
  const names = ['cf_n_height', 'cf_s_hand_R', 'cf_s_head', 'cf_s_neck', 'cf_s_hand_L']
  names.push('cf_d_kokan', 'cf_d_shoulder_L', 'cf_d_shoulder_R')
  names.push('cf_s_spine01', 'cf_s_spine02', 'cf_s_spine03', 'cf_s_waist01', 'cf_s_waist02')
  for (const side of ['L', 'R']) {
    for (const part of [
      'shoulder02',
      'arm01',
      'arm02',
      'arm03',
      'forearm01',
      'forearm02',
      'wrist',
      'siri',
      'thigh01',
      'thigh02',
      'thigh03',
      'leg01',
      'leg02',
      'leg03',
    ])
      names.push('cf_s_' + part + '_' + side)
  }
  names.push('cf_hit_waist_L', 'cf_hit_berry', 'cf_hit_spine02_L', 'cf_hit_spine01')
  for (const side of ['L', 'R'])
    for (const part of ['siri', 'shoulder', 'arm']) names.push('cf_hit_' + part + '_' + side)
  names.push('cf_d_sk_top')
  for (let i = 0; i < 8; i++) names.push('cf_d_sk_0' + i + '_00')
  for (const side of ['L', 'R']) {
    for (const part of [
      's_bust00',
      'd_bust01',
      'd_bust02',
      'd_bust03',
      's_bust01',
      's_bust02',
      's_bust03',
      'hit_bust02',
      'd_bnip01',
      's_bnip01',
      's_bnip025',
      's_bnip015',
      's_bnip02',
      's_bnipacc',
    ])
      names.push('cf_' + part + '_' + side)
  }
  const nodes = names.map((name, i) => ({
    name,
    parent: i === 0 ? -1 : 0,
    local: identity.slice(),
  }))
  nodes[3]!.local.set([1, 2, 3, 0, 0, 1, 0, 4, 5, 6])
  const body = createMakerBoneList(nodes, 'body', 0, 0)
  // A later attachment duplicates the hand name, outside the body table.
  nodes.push({ name: 'cf_s_hand_R', parent: 1, local: identity.slice() })
  const tracks = new Map<string, Float32Array>()
  const bindings: ShapeBinding[] = []
  function track(name: string, control: number, axes: number[], key: (frame: number) => number[]) {
    const keys = tracks.get(name) ?? new Float32Array(225)
    tracks.set(name, keys)
    for (let i = 0; i < 25; i++) {
      const values = key(i)
      for (const [j, axis] of axes.entries()) keys[9 * i + axis] = values[j]!
    }
    bindings.push({ name, control, axes, keys })
  }
  track('cf_a_height', 0, [6, 7, 8], (i) => [1 + i / 24, 2, 3])
  track('cf_a_height_aid', 0, [6, 7, 8], (i) => [1.055, 1 + i / 24, 2])
  track('cf_a_head', 1, [6, 7, 8], (i) => [i === 1 ? 0.75 : 4, 1, 1 + i / 24])
  track('cf_a_neck', 2, [6], (i) => [1 + i / 24])
  track('cf_a_neck', 3, [2, 8], (i) => [i / 24, 1 - i / 48])
  track('cf_a_dan', 25, [2], (i) => [i / 48])
  // Independent masks for the high-poly trunk and limbs. Keep every
  // synthetic track neutral except the components set in each test.
  function bind(name: string, control: number, ...axes: number[]) {
    track('cf_a_' + name, control, axes, () => axes.map((axis) => (axis < 6 ? 0 : 1)))
  }
  bind('spine03', 14, 6)
  bind('spine03', 15, 8)
  for (const [part, control] of [
    ['spine02', 16],
    ['spine01', 18],
    ['waist01', 22],
    ['waist02', 24],
  ] as const) {
    bind(part, control, 6)
    bind(part, control + 1, 2, 8)
  }
  bind('spine01', 20, 1)
  bind('spine02_aid_berry', 21, 2, 8)
  bind('berry', 21, 1, 2, 3, 6, 7, 8)
  bind('siri', 26, 2, 6, 7, 8)
  bind('siri', 27, 1, 3)
  bind('shoulder', 37, 1, 6, 7)
  bind('shoulder', 38, 8)
  bind('arm02', 39, 1, 7)
  bind('arm02', 40, 2, 8)
  for (const part of ['arm03_blend01', 'arm03_blend02', 'farm01', 'farm02_blend01']) {
    const control = part.startsWith('arm') ? 39 : 41
    bind(part, control, 7)
    bind(part, control + 1, 8)
  }
  bind('farm02_blend03', 43, 7, 8)
  bind('farm03', 43, 7, 8)
  bind('leg03', 35, 6)
  bind('leg03', 36, 8)
  for (const side of ['L', 'R']) {
    for (const limb of ['shoulder', 'arm']) {
      bind(limb + '_' + side + '_aid03', 14, 0)
      bind(limb + '_' + side + '_aid03', 15, 8)
    }
    for (const part of ['thigh01', 'thigh03']) {
      const control = part === 'thigh01' ? 28 : 30
      bind(part + '_' + side, control, 0, 5, 6)
      bind(part + '_' + side, control + 1, 2, 3, 8)
    }
    bind('thigh01_' + side + '_aid', 24, 0, 6)
    bind('thigh01_' + side + '_aid', 25, 8)
    bind('thigh02_' + side + '_blend01', 28, 0, 6)
    bind('thigh02_' + side + '_blend01', 29, 2, 8)
    bind('thigh02_' + side + '_blend03', 30, 0, 6)
    bind('thigh02_' + side + '_blend03', 31, 2, 8)
    bind('leg01_' + side, 32, 0, 6)
    bind('leg01_' + side, 33, 2, 8)
    bind('leg02_' + side, 34, 1, 2, 6, 8)
  }
  bind('hit_siri_shape1', 25, 0, 2, 6, 7, 8)
  bind('hit_siri_shape2', 24, 0, 1)
  bind('hit_siri_shape3', 26, 0, 2, 6, 7, 8)
  bind('hit_siri_shape3', 27, 1)
  bind('hit_siri_shape4', 29, 0, 1, 6, 7, 8)
  bind('hit_siri_shape5', 28, 0)
  bind('hit_siri_shape6', 23, 2, 6, 7, 8)
  bind('hit_waist_shape1', 22, 0, 1, 2, 6, 7, 8)
  bind('hit_waist_shape2', 23, 0, 1, 2, 6, 7, 8)
  bind('hit_waist_shape3', 21, 0, 1, 2, 6, 7, 8)
  bind('hit_spinety_shape', 20, 1)
  bind('hit_waist_shape4', 18, 0, 1, 6, 7, 8)
  bind('hit_waist_shape5', 19, 0, 1, 6, 7, 8)
  bind('hit_berry_shape', 21, 0, 1, 2, 6, 7, 8)
  bind('hit_berry_shape2', 19, 1, 2, 6, 7, 8)
  bind('hit_berry_shape3', 23, 1, 2, 6, 7, 8)
  bind('hit_spine02_shape1', 16, 0, 1)
  bind('hit_spine02_shape2', 17, 0, 1, 6, 7, 8)
  bind('hit_spine02_shape3', 21, 0, 1, 2, 6, 7, 8)
  bind('hit_shoulder_shape1', 14, 0, 1, 2, 6, 7, 8)
  bind('hit_shoulder_shape2', 15, 0, 1, 2, 6, 7, 8)
  bind('hit_shoulder_shape3', 37, 0, 1)
  for (const [part, control] of [
    [2, 39],
    [3, 37],
    [4, 41],
  ] as const) {
    bind('hit_arm_shape' + part, control, 7)
    bind('hit_arm_shape' + part, control + 1, 8)
  }
  bind('hit_spine01_shape1', 19, 2, 6, 7, 8)
  bind('hit_spine01_shape2', 21, 2, 6, 7, 8)

  bind('sk_berry', 21, 0, 2)
  bind('sk_siri', 26, 0, 2)
  bind('sk_siri', 27, 3)
  bind('sk_thigh01_sx', 28, 3)
  bind('sk_thigh01_sz', 29, 3)
  for (const i of [1, 2, 3, 5, 6, 7]) {
    bind('sk_0' + i + '_00', 22, 0, 2, 3, 4, 5)
    bind('sk_0' + i + '_01', 24, 0, 3)
  }
  for (const i of [0, 1, 3, 4, 5, 7]) {
    bind('sk_0' + i + '_00', 23, 2, 3, 4, 5)
    bind('sk_0' + i + '_01', 25, 2, 5)
  }
  bind('bust_ty', 5, 1, 2)
  bind('bust00_aid03_sz', 15, 2)
  bind('bust00_aid02_sz', 17, 2)
  bind('bust_L_ry', 6, 2, 4)
  bind('bust_R_ry', 6, 4)
  bind('bust_rx', 8, 2, 3)
  bind('bust_L_tx', 7, 0)
  bind('bust_R_tx', 7, 0)
  bind('bust01_size', 4, 1, 2, 3, 4, 6, 7, 8)
  bind('bust02_size', 4, 1, 2, 3, 6, 7, 8)
  bind('bust_tz', 9, 2, 6, 7, 8)
  bind('bust03_size', 4, 1, 2, 3, 6, 7, 8)
  bind('bust01_shape1', 10, 0, 2, 4, 6, 7)
  bind('bust02_shape1', 10, 0, 2, 4, 6, 7, 8)
  bind('bust03_shape1', 10, 2, 6, 7, 8)
  bind('hit_bust_shape1', 4, 0, 1, 2, 6, 7, 8)
  bind('hit_bust_shape2', 9, 2, 6, 7, 8)
  bind('bnip01', 11, 0, 2, 6, 7, 8)
  bind('bnip01_size', 4, 2, 6, 7, 8)
  bind('d_bnip01_size', 4, 6, 7, 8)
  bind('bnip02_size', 4, 2)
  bind('bnip02_size', 12, 7, 8)
  bind('bnip015_size', 4, 2, 6)
  bind('bnip015_size', 11, 7, 8)
  bind('bnip02', 13, 2, 6, 7, 8)
  bind('bnipacc_stand', 13, 2)
  bind('bnipacc_size', 4, 6, 7, 8)
  const curves: MakerCurves = {
    body: { tracks, bindings },
    head: { tracks: new Map(), bindings: [] },
  }
  const values = new Float32Array(96)
  values.set([0.25, 1 / 24, 0.5, 0.75])
  function constant(name: string, axis: number, value: number) {
    const keys = tracks.get('cf_a_' + name)!
    for (let i = 0; i < 25; i++) keys[i * 9 + axis] = value
  }
  function transform(local: Float64Array, name: string) {
    const k = body.nodes.get('cf_' + name)! * 10
    return Array.from(local.slice(k, k + 10))
  }
  return { nodes, body, curves, values, bindings, constant, transform }
}
