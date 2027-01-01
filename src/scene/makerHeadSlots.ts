import type { MakerMesh } from '../gpu/maker'

interface HeadRenderer {
  readonly geometry: Pick<MakerMesh, 'name' | 'positions'>
  readonly expression?: { readonly rendererId: bigint } | undefined
}

const levels = ['cf_O_namida_S', 'cf_O_namida_M', 'cf_O_namida_L']

export function makerTearName(level: number) {
  if (!Number.isInteger(level) || level < 0 || level > levels.length)
    throw new RangeError('Invalid Maker tear level')
  return levels[level - 1]
}

/** Keep the original renderer order, including the selected tear mesh.
 * The material queue controls transparency independently of morph slots. */
export function makerHeadSlots(
  renderers: ReadonlyMap<bigint, HeadRenderer>,
  doubleTooth: boolean,
  tears: number,
) {
  const selected = makerTearName(tears)
  const seen = new Set<string>()
  const entries: { id: bigint; name: string; positions: Float32Array }[] = []
  const expressions = new Map<number, bigint>()
  let tear: bigint | undefined
  let tongue: number | undefined
  for (const [id, { geometry, expression }] of renderers) {
    const { name, positions } = geometry
    if (seen.has(name) || (expression && expression.rendererId !== id))
      throw new Error('Ambiguous Maker head renderer: ' + name)
    seen.add(name)
    if (levels.includes(name)) {
      if (name !== selected) continue
      if (!expression) throw new Error('Missing Maker tear expression: ' + name)
      tear = id
    }
    if (name === 'cf_O_canine' && !doubleTooth) continue
    if (name === 'o_tang') tongue = entries.length
    if (expression) expressions.set(entries.length, id)
    entries.push({ id, name, positions })
  }
  if (
    tongue === undefined ||
    !expressions.has(tongue) ||
    !seen.has('cf_O_canine') ||
    levels.some((name) => !seen.has(name))
  )
    throw new Error('Incomplete Maker head renderers')
  return {
    entries,
    expressions,
    tongue,
    tear,
    bind(...groups: ReadonlyMap<bigint, MakerMesh>[]) {
      const byId = new Map<bigint, MakerMesh>()
      for (const group of groups)
        for (const [id, mesh] of group) {
          if (byId.has(id)) throw new Error('Duplicate Maker head surface')
          byId.set(id, mesh)
        }
      if (byId.size !== entries.length) throw new Error('Incomplete Maker head surfaces')
      return entries.map(({ id, name, positions }) => {
        const mesh = byId.get(id)
        if (!mesh || mesh.name !== name || mesh.positions !== positions)
          throw new Error('Mismatched Maker head surface: ' + name)
        return mesh
      })
    },
  }
}
