import type { Property } from './property'

/** One directed link. Input and output must use the same space unless mapped explicitly. */
export interface Constraint {
  readonly id: string
  readonly owner: string
  readonly source: string
  readonly target: string
  readonly priority: number
  readonly enabled?: boolean
  /** Optional switch read after target animation, before resolving dependencies. */
  readonly gate?: string
  readonly weight?: number
  readonly transform?: (value: Property) => Property
}

interface Conflict {
  readonly link: Constraint
  readonly path: readonly string[]
}

/** Links arrive in increasing priority and then source order. Keep the strongest
 * edges first. A back edge disables just that constraint, not the entire component. */
export function orderConstraints(links: readonly Constraint[]) {
  const edges = new Map<string, Constraint[]>()
  const incoming = new Map<string, number>()
  const conflicts: Conflict[] = []

  function cycle({ source, target }: Constraint) {
    if (source === target) return [source, source]
    if (!edges.has(target) || !incoming.has(source)) return
    const queue = [target]
    const before = new Map<string, string>()
    for (const node of queue) {
      for (const edge of edges.get(node) ?? []) {
        const next = edge.target
        if (before.has(next)) continue
        before.set(next, node)
        if (next === source) {
          const path = [source]
          for (let at = source; at !== target;) {
            at = before.get(at)!
            path.push(at)
          }
          return [source, ...path.reverse()]
        }
        queue.push(next)
      }
    }
  }

  for (const link of links.toReversed()) {
    const path = cycle(link)
    if (path) {
      conflicts.push({ link, path })
      continue
    }
    const outgoing = edges.get(link.source) ?? []
    outgoing.push(link)
    edges.set(link.source, outgoing)
    incoming.set(link.target, (incoming.get(link.target) ?? 0) + 1)
  }

  // Group by destination so competing writes always run in declared order,
  // independent of the order in which the source nodes become ready.
  const rank = new Map(links.map((link, index) => [link, index]))
  const groups = new Map<string, Constraint[]>()
  const ready = [...edges.keys()].filter((id) => !incoming.has(id))
  const ordered: Constraint[] = []
  for (const id of ready) {
    for (const edge of edges.get(id) ?? []) {
      const group = groups.get(edge.target) ?? []
      group.push(edge)
      groups.set(edge.target, group)
      const pending = incoming.get(edge.target)! - 1
      incoming.set(edge.target, pending)
      if (!pending) {
        ready.push(edge.target)
        for (const item of group.sort((a, b) => rank.get(a)! - rank.get(b)!)) ordered.push(item)
      }
    }
  }
  return { ordered, conflicts }
}
