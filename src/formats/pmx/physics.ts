import type { PmxReader } from './reader'

interface Limits {
  readonly bones: number
  readonly materials: number
  readonly vertices: number
}

function collision(r: PmxReader) {
  const group = r.u8()
  r.check(group < 16, 'Collision group outside 0-15')
  return { group, mask: r.u16() }
}

function rigid(r: PmxReader, id: number, limits: Limits) {
  const offset = r.offset
  const name = r.text(),
    nameEn = r.text()
  const bone = r.index('bone')
  r.check(bone >= -1 && bone < limits.bones, 'Missing rigid body bone ' + bone)
  const filter = collision(r)
  const shape = r.u8()
  r.check(shape <= 2, 'Unknown rigid body shape ' + shape)
  const size = r.vec(3),
    position = r.vec(3),
    rotation = r.vec(3)
  const mass = r.f32(),
    linearDamping = r.f32(),
    angularDamping = r.f32()
  const restitution = r.f32(),
    friction = r.f32(),
    mode = r.u8()
  r.check(mode <= 2, 'Unknown rigid body mode ' + mode)
  return {
    id,
    offset,
    length: r.offset - offset,
    name,
    nameEn,
    bone,
    ...filter,
    shape,
    size,
    position,
    rotation,
    mass,
    linearDamping,
    angularDamping,
    restitution,
    friction,
    mode,
  }
}

function joint(r: PmxReader, id: number, count: number) {
  const offset = r.offset
  const name = r.text(),
    nameEn = r.text()
  const type = r.u8()
  r.check(
    type === 0 || (r.version === '2.1' && type <= 5),
    'Unsupported physics joint type ' + type,
  )
  const a = r.index('rigid'),
    b = r.index('rigid')
  r.check(a >= -1 && a < count && b >= -1 && b < count, 'Missing joint rigid body')
  // All six joint types use the same wire layout. Some fields serve different
  // purposes depending on type, and inverted limits can represent a free axis.
  const position = r.vec(3),
    rotation = r.vec(3)
  const translationMin = r.vec(3),
    translationMax = r.vec(3)
  const rotationMin = r.vec(3),
    rotationMax = r.vec(3)
  const translationSpring = r.vec(3),
    rotationSpring = r.vec(3)
  return {
    id,
    offset,
    length: r.offset - offset,
    name,
    nameEn,
    type,
    a,
    b,
    position,
    rotation,
    translationMin,
    translationMax,
    rotationMin,
    rotationMax,
    translationSpring,
    rotationSpring,
  }
}

function soft(
  r: PmxReader,
  id: number,
  limits: Limits,
  rigidCount: number,
  budget: { anchors: number; pins: number },
) {
  const offset = r.offset
  const name = r.text(),
    nameEn = r.text()
  const shape = r.u8()
  r.check(shape <= 1, 'Unknown soft body shape ' + shape)
  const material = r.index('material')
  r.check(material >= 0 && material < limits.materials, 'Missing soft body material ' + material)
  const filter = collision(r)
  const flags = r.u8()
  const linkDistance = r.i32(),
    clusters = r.i32()
  r.check(linkDistance >= 0 && clusters >= 0, 'Negative soft body parameter')
  const mass = r.f32(),
    margin = r.f32(),
    aero = r.i32()
  r.check(aero >= 0 && aero <= 4, 'Unknown aerodynamics model ' + aero)
  const config = {
    vcf: r.f32(),
    dp: r.f32(),
    dg: r.f32(),
    lf: r.f32(),
    pr: r.f32(),
    vc: r.f32(),
    df: r.f32(),
    mt: r.f32(),
    chr: r.f32(),
    khr: r.f32(),
    shr: r.f32(),
    ahr: r.f32(),
  }
  const cluster = {
    srhr: r.f32(),
    skhr: r.f32(),
    sshr: r.f32(),
    srSplit: r.f32(),
    skSplit: r.f32(),
    ssSplit: r.f32(),
  }
  const iterations = { velocity: r.i32(), position: r.i32(), drift: r.i32(), cluster: r.i32() }
  r.check(
    Object.values(iterations).every((n) => n >= 0),
    'Negative solver iteration count',
  )
  // PMX Editor stores LST, AST and VST as three floats after the four integer counts.
  const stiffness = { linear: r.f32(), angular: r.f32(), volume: r.f32() }
  const count = r.count('anchors', r.widths.rigid + r.widths.vertex + 1, budget.anchors)
  budget.anchors -= count
  const vertex = () => {
    const index = r.index('vertex')
    r.check(index >= 0 && index < limits.vertices, 'Missing soft body vertex ' + index)
    return index
  }
  const anchors = Array.from({ length: count }, () => {
    const offset = r.offset
    const rigid = r.index('rigid')
    r.check(rigid >= 0 && rigid < rigidCount, 'Missing anchor rigid body ' + rigid)
    const index = vertex()
    const near = r.u8()
    r.check(near <= 1, 'Unknown anchor near mode')
    return { offset, rigid, vertex: index, near: near === 1 }
  })
  const pins = new Uint32Array(r.count('pins', r.widths.vertex, budget.pins))
  budget.pins -= pins.length
  for (let i = 0; i < pins.length; i++) pins[i] = vertex()
  return {
    id,
    offset,
    length: r.offset - offset,
    name,
    nameEn,
    shape,
    material,
    ...filter,
    flags,
    linkDistance,
    clusters,
    mass,
    margin,
    aero,
    config,
    cluster,
    iterations,
    stiffness,
    anchors,
    pins,
  }
}

export function readPhysics(r: PmxReader, limits: Limits) {
  const rigidCount = r.count('rigid bodies', 69 + r.widths.bone, 65536)
  const rigids = Array.from({ length: rigidCount }, (_, i) => rigid(r, i, limits))
  const jointCount = r.count('physics joints', 105 + 2 * r.widths.rigid, 65536)
  const jointsPhysics = Array.from({ length: jointCount }, (_, i) => joint(r, i, rigidCount))
  const softCount = r.version === '2.1' ? r.count('soft bodies', 141 + r.widths.material, 16384) : 0
  const remaining = { anchors: 262144, pins: 1_000_000 }
  const softBodies = Array.from({ length: softCount }, (_, i) =>
    soft(r, i, limits, rigidCount, remaining),
  )
  return { rigids, jointsPhysics, softBodies }
}
