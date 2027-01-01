// AccessoryParentKey order. The second column is the separate RefObjKey
// used to look up the Transform. The two enums even order limbs differently.
const parents = [
  ['none', null],
  ['a_n_hair_pony', 2],
  ['a_n_hair_twin_L', 3],
  ['a_n_hair_twin_R', 4],
  ['a_n_hair_pin', 5],
  ['a_n_hair_pin_R', 6],
  ['a_n_headtop', 7],
  ['a_n_headflont', 8],
  ['a_n_head', 9],
  ['a_n_headside', 10],
  ['a_n_earrings_L', 12],
  ['a_n_earrings_R', 13],
  ['a_n_megane', 11],
  ['a_n_nose', 14],
  ['a_n_mouth', 15],
  ['a_n_neck', 16],
  ['a_n_bust_f', 17],
  ['a_n_bust', 18],
  ['a_n_nip_L', 19],
  ['a_n_nip_R', 20],
  ['a_n_back', 21],
  ['a_n_back_L', 22],
  ['a_n_back_R', 23],
  ['a_n_waist', 24],
  ['a_n_waist_f', 25],
  ['a_n_waist_b', 26],
  ['a_n_waist_L', 27],
  ['a_n_waist_R', 28],
  ['a_n_leg_L', 29],
  ['a_n_knee_L', 31],
  ['a_n_ankle_L', 33],
  ['a_n_heel_L', 35],
  ['a_n_leg_R', 30],
  ['a_n_knee_R', 32],
  ['a_n_ankle_R', 34],
  ['a_n_heel_R', 36],
  ['a_n_shoulder_L', 37],
  ['a_n_elbo_L', 39],
  ['a_n_arm_L', 41],
  ['a_n_wrist_L', 43],
  ['a_n_shoulder_R', 38],
  ['a_n_elbo_R', 40],
  ['a_n_arm_R', 42],
  ['a_n_wrist_R', 44],
  ['a_n_hand_L', 45],
  ['a_n_ind_L', 47],
  ['a_n_mid_L', 49],
  ['a_n_ring_L', 51],
  ['a_n_hand_R', 46],
  ['a_n_ind_R', 48],
  ['a_n_mid_R', 50],
  ['a_n_ring_R', 52],
  ['a_n_dan', 53],
  ['a_n_kokan', 54],
  ['a_n_ana', 55],
] as const

const byName = new Map<string, number>(parents.map(([name], i) => [name, i]))

/** Snapshot accessory targets from the same head and body hierarchies used
 * to register references. Later attachments cannot become new anchors. */
export function accessoryReferences(
  body: ReadonlyMap<string, number>,
  head: ReadonlyMap<string, number>,
) {
  const refs = new Map<number, number>()
  function add(key: number, node: number | undefined) {
    if (node !== undefined) refs.set(key, node)
  }
  add(0, body.get('cf_s_head'))
  add(1, head.get('cf_J_FaceUp_ty'))
  for (const [name, ref] of parents) {
    if (ref !== null) add(ref, (ref <= 15 ? head : body).get(name))
  }
  return refs
}

/** Both case-sensitive Enum.Parse calls accept signed integers and combine
 * comma-separated names by bitwise OR. Keep the saved spelling unchanged. */
export function accessoryParent(key: string) {
  const text = key.trim()
  let part = 0,
    reference: number | null = 0
  if (/^[+-]?\d+$/.test(text)) {
    part = Number(text)
    if (part < -0x80000000 || part > 0x7fffffff) throw new Error('Invalid accessory parent number')
    reference = part
  } else {
    for (const name of text.split(',')) {
      const id = byName.get(name.trim())
      if (id === undefined) throw new Error('Unknown accessory parent ' + key)
      part |= id
      const ref = parents[id]![1]
      if (ref === null) reference = null
      else if (reference !== null) reference |= ref
    }
  }
  return { reference, partsOfHead: part >= 1 && part <= 14 }
}
