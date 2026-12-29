import type { PmxReader, PmxText } from './reader'

interface Span {
  readonly offset: number
  readonly length: number
}

interface Named extends Span {
  readonly id: number
  readonly name: PmxText
  readonly nameEn: PmxText
}

type Vector = readonly number[]
type Offsets<K extends number, T> = {
  readonly type: K
  readonly entries: readonly (Span & Readonly<T>)[]
}

type MorphData =
  | Offsets<0 | 9, { morph: number; weight: number }>
  | Offsets<1, { vertex: number; displacement: Vector }>
  | Offsets<2, { bone: number; translation: Vector; rotation: Vector }>
  | Offsets<3 | 4 | 5 | 6 | 7, { vertex: number; delta: Vector }>
  | Offsets<
      8,
      {
        /** -1 targets all materials. */
        material: number
        /** 0 multiplies, 1 adds. */
        operation: 0 | 1
        diffuse: Vector
        specular: Vector
        specularPower: number
        ambient: Vector
        edgeColor: Vector
        edgeSize: number
        texture: Vector
        sphere: Vector
        toon: Vector
      }
    >
  | Offsets<10, { rigid: number; local: boolean; velocity: Vector; torque: Vector }>

export type PmxMorph = Named & { readonly panel: number } & MorphData

export interface PmxDisplay extends Named {
  readonly special: boolean
  readonly entries: readonly (Span & { readonly kind: 'bone' | 'morph'; readonly index: number })[]
}

interface Limits {
  readonly vertices: number
  readonly bones: number
  readonly materials: number
}

function flag(r: PmxReader, label: string): 0 | 1 {
  const value = r.u8()
  if (value !== 0 && value !== 1) r.fail('Invalid ' + label + ' flag ' + value)
  return value
}

export function readMorphs(
  r: PmxReader,
  limits: Limits,
): {
  readonly morphs: readonly PmxMorph[]
  readonly displays: readonly PmxDisplay[]
} {
  const count = r.count('morph', 14, 131072)
  const morphs: PmxMorph[] = []
  const widths = r.widths
  const sizes = {
    vertex: limits.vertices,
    bone: limits.bones,
    material: limits.materials,
    morph: count,
  }
  // Charge the entire section for its entries and nested vector allocations.
  let budget = 1_000_000

  function reference(kind: keyof typeof sizes) {
    const at = r.offset
    const index = r.index(kind)
    if (index < (kind === 'material' ? -1 : 0) || index >= sizes[kind])
      r.fail('Invalid ' + kind + ' index ' + index + ' at byte ' + at)
    return index
  }

  function entries<T>(bytes: number, read: () => T, cost = 1) {
    const size = r.count('morph entry', bytes, Math.floor(budget / cost))
    budget -= size * cost
    const output: (Span & T)[] = []
    for (let i = 0; i < size; i++) {
      const offset = r.offset
      const value = read()
      output.push({ offset, length: r.offset - offset, ...value })
    }
    return output
  }

  function data(type: number): MorphData {
    if (type >= 9 && type <= 10 && r.version !== '2.1')
      r.fail('Morph type ' + type + ' requires PMX 2.1')
    switch (type) {
      case 0:
      case 9:
        return {
          type,
          entries: entries(widths.morph + 4, () => ({
            morph: reference('morph'),
            weight: r.f32(),
          })),
        }
      case 1:
        return {
          type,
          entries: entries(widths.vertex + 12, () => ({
            vertex: reference('vertex'),
            displacement: r.vec(3),
          })),
        }
      case 2:
        return {
          type,
          entries: entries(
            widths.bone + 28,
            () => ({ bone: reference('bone'), translation: r.vec(3), rotation: r.vec(4) }),
            2,
          ),
        }
      // An additional UV channel can start at zero even if no base value
      // for that channel was stored in the vertex table.
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
        return {
          type,
          entries: entries(widths.vertex + 16, () => ({
            vertex: reference('vertex'),
            delta: r.vec(4),
          })),
        }
      case 8:
        return {
          type,
          entries: entries(
            widths.material + 113,
            () => ({
              material: reference('material'),
              operation: flag(r, 'material operation'),
              diffuse: r.vec(4),
              specular: r.vec(3),
              specularPower: r.f32(),
              ambient: r.vec(3),
              edgeColor: r.vec(4),
              edgeSize: r.f32(),
              texture: r.vec(4),
              sphere: r.vec(4),
              toon: r.vec(4),
            }),
            8,
          ),
        }
      case 10:
        return {
          type,
          entries: entries(
            widths.rigid + 25,
            () => {
              // The rigid body table comes later. Its reader checks the upper bound.
              const rigid = r.index('rigid')
              r.check(rigid >= 0, 'Negative impulse rigid body index')
              return {
                rigid,
                local: !!flag(r, 'impulse local'),
                velocity: r.vec(3),
                torque: r.vec(3),
              }
            },
            2,
          ),
        }
      default:
        return r.fail('Unknown morph type ' + type)
    }
  }

  for (let id = 0; id < count; id++) {
    const offset = r.offset
    const name = r.text()
    const nameEn = r.text()
    const panel = r.u8()
    r.check(panel <= 4, 'Invalid morph panel ' + panel)
    const details = data(r.u8())
    morphs.push({ id, offset, length: r.offset - offset, name, nameEn, panel, ...details })
  }
  // PMX groups cannot nest. A flip can refer to any slot, including itself.
  for (const morph of morphs) {
    if (morph.type !== 0) continue
    for (const entry of morph.entries)
      if (morphs[entry.morph]!.type === 0) r.fail('Nested group morph at byte ' + entry.offset)
  }

  const displayCount = r.count('display', 13, 65536)
  const displays: PmxDisplay[] = []
  let remaining = 262144
  const minimum = 1 + Math.min(widths.bone, widths.morph)
  for (let id = 0; id < displayCount; id++) {
    const offset = r.offset
    const name = r.text()
    const nameEn = r.text()
    const special = !!flag(r, 'special display')
    const size = r.count('display entry', minimum, remaining)
    remaining -= size
    const entries: PmxDisplay['entries'][number][] = []
    for (let i = 0; i < size; i++) {
      const start = r.offset
      const kind = flag(r, 'display entry') ? 'morph' : 'bone'
      const index = reference(kind)
      entries.push({ kind, index, offset: start, length: r.offset - start })
    }
    displays.push({ id, offset, length: r.offset - offset, name, nameEn, special, entries })
  }
  return { morphs, displays }
}
