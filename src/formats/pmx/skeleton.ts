import type { PmxReader, PmxText } from './reader'

type Vector = readonly number[]

export interface PmxIkLink {
  readonly offset: number
  readonly length: number
  readonly bone: number
  /** Original component limits, in radians. */
  readonly limits: { lower: Vector; upper: Vector } | null
}

export interface PmxBone {
  readonly id: number
  readonly offset: number
  readonly length: number
  readonly name: PmxText
  readonly nameEn: PmxText
  /** Absolute rest position in PMX model space. */
  readonly position: Vector
  readonly positionOffset: number
  readonly parent: number
  readonly layer: number
  readonly flags: number
  readonly rotatable: boolean
  readonly movable: boolean
  readonly visible: boolean
  readonly enabled: boolean
  readonly afterPhysics: boolean
  readonly tail: { bone: number } | { displacement: Vector }
  readonly append: {
    parent: number
    weight: number
    local: boolean
    rotation: boolean
    translation: boolean
  } | null
  readonly fixedAxis: Vector | null
  readonly localAxes: { x: Vector; z: Vector } | null
  /** Signed lookup key in the external model, not an index into this skeleton. */
  readonly externalParent: number | null
  readonly ik: {
    offset: number
    target: number
    iterations: number
    angleLimit: number
    links: readonly PmxIkLink[]
  } | null
}

export interface PmxSkeleton {
  readonly bones: readonly PmxBone[]
  /** Parent-first traversal for hierarchy operations. */
  readonly order: readonly number[]
  /** Native PMX phases, layers, then file order within a layer. */
  readonly deformOrder: readonly number[]
}

// Follow one relation at a time. Append inputs are independent of the parent
// hierarchy. IK links and display tails do not introduce parent edges.
function traversal(r: PmxReader, bones: readonly PmxBone[], append: boolean) {
  const state = new Uint8Array(bones.length)
  const order: number[] = []
  const path: number[] = []
  for (const bone of bones) {
    let at = bone.id
    while (at !== -1 && state[at] === 0) {
      state[at] = 1
      path.push(at)
      const current = bones[at]!
      at = append ? (current.append?.parent ?? -1) : current.parent
    }
    if (at !== -1 && state[at] === 1)
      r.fail(
        'Cyclic ' +
          (append ? 'append' : 'parent') +
          ' chain at bone ' +
          at +
          ' starting at byte ' +
          bones[at]!.offset,
      )
    while (path.length) {
      const completed = path.pop()!
      state[completed] = 2
      if (!append) order.push(completed)
    }
  }
  return order
}

export function readSkeleton(r: PmxReader): PmxSkeleton {
  const count = r.count('bone', 26 + 2 * r.widths.bone, 131072)
  const bones: PmxBone[] = []
  let linksLeft = 262144
  let hasAppend = false

  function reference(label: string, optional = false) {
    const at = r.offset
    const id = r.index('bone')
    if (id < (optional ? -1 : 0) || id >= count)
      r.fail('Invalid ' + label + ' index ' + id + ' at byte ' + at)
    return id
  }

  function readIk() {
    const offset = r.offset
    const target = reference('IK target')
    const iterations = r.i32()
    r.check(iterations >= 0, 'Negative IK iteration count')
    const angleLimit = r.f32()
    const size = r.count('IK link', r.widths.bone + 1, linksLeft)
    linksLeft -= size
    const links: PmxIkLink[] = []
    for (let i = 0; i < size; i++) {
      const start = r.offset
      const bone = reference('IK link')
      const limited = r.u8()
      r.check(limited <= 1, 'Invalid IK link limit flag')
      const limits = limited ? { lower: r.vec(3), upper: r.vec(3) } : null
      links.push({ offset: start, length: r.offset - start, bone, limits })
    }
    return { offset, target, iterations, angleLimit, links }
  }

  for (let id = 0; id < count; id++) {
    const offset = r.offset
    const name = r.text()
    const nameEn = r.text()
    const positionOffset = r.offset
    const position = r.vec(3)
    const parent = reference('bone parent', true)
    const layer = r.i32()
    const flags = r.u16()
    const tail = flags & 1 ? { bone: reference('bone tail', true) } : { displacement: r.vec(3) }
    const append =
      flags & 0x300
        ? {
            parent: reference('append parent'),
            weight: r.f32(),
            local: !!(flags & 0x80),
            rotation: !!(flags & 0x100),
            translation: !!(flags & 0x200),
          }
        : null
    if (append) hasAppend = true
    const fixedAxis = flags & 0x400 ? r.vec(3) : null
    const localAxes = flags & 0x800 ? { x: r.vec(3), z: r.vec(3) } : null
    const externalParent = flags & 0x2000 ? r.i32() : null
    const ik = flags & 0x20 ? readIk() : null
    bones.push({
      id,
      offset,
      length: r.offset - offset,
      name,
      nameEn,
      positionOffset,
      position,
      parent,
      layer,
      flags,
      rotatable: !!(flags & 2),
      movable: !!(flags & 4),
      visible: !!(flags & 8),
      enabled: !!(flags & 16),
      afterPhysics: !!(flags & 0x1000),
      tail,
      append,
      fixedAxis,
      localAxes,
      externalParent,
      ik,
    })
  }
  const order = traversal(r, bones, false)
  if (hasAppend) traversal(r, bones, true)
  const deformOrder = bones
    .map((b) => b.id)
    .sort((a, b) => {
      const left = bones[a]!
      const right = bones[b]!
      return (
        Number(left.afterPhysics) - Number(right.afterPhysics) || left.layer - right.layer || a - b
      )
    })
  return { bones, order, deformOrder }
}
