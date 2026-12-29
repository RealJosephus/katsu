import type { AssetIndex, AssetRef, ControlTarget, Dependency } from './index'

export interface ActorRef {
  readonly id: string
  readonly name: string
  readonly asset: AssetRef
}

export interface TrackRef extends Omit<ControlTarget, 'id'> {
  readonly id: string
  readonly actorId: string
  readonly resource?: AssetRef
}

export interface Binding {
  readonly track: TrackRef
  readonly status: 'bound' | 'unbound'
  readonly target: string | null
  readonly message: string
}

/** Re-resolve the original targets even after replacement, loss and repair. */
export function inspectBindings(
  index: AssetIndex,
  actors: readonly ActorRef[],
  tracks: readonly TrackRef[],
) {
  const byId = new Map<string, ActorRef>()
  const roots: Dependency[] = []
  const trackIds = new Set<string>()
  for (const actor of actors) {
    if (!actor.id || byId.has(actor.id)) throw new Error('Invalid actor identity: ' + actor.id)
    byId.set(actor.id, actor)
    roots.push({ owner: actor.id, reference: actor.asset })
  }
  const bindings = tracks.map((track): Binding => {
    if (!track.id || trackIds.has(track.id)) throw new Error('Invalid track identity: ' + track.id)
    trackIds.add(track.id)
    const unbound = (message: string): Binding => ({
      track,
      status: 'unbound',
      target: null,
      message,
    })
    if (track.resource) roots.push({ owner: track.actorId, reference: track.resource })
    const actor = byId.get(track.actorId)
    if (!actor) return unbound('Missing actor: ' + track.actorId)
    const model = index.resolve(actor.asset)
    if (model.status !== 'resolved') return unbound(model.message)
    const candidates =
      model.candidate.entry.targets?.filter(
        (target) =>
          target.kind === track.kind &&
          target.path === track.path &&
          target.channel === track.channel,
      ) ?? []
    const control = candidates[0]
    if (!control) return unbound(`Missing ${track.kind} target: ${track.path}`)
    if (candidates.length !== 1) return unbound(`Ambiguous ${track.kind} target: ${track.path}`)
    if (track.resource) {
      const { diagnostics } = index.inspect([{ owner: actor.id, reference: track.resource }])
      if (diagnostics[0]) return unbound(diagnostics[0].message)
    }
    const target = [actor.id, control.kind, control.id, control.channel]
      .map(encodeURIComponent)
      .join('/')
    return { track, status: 'bound', target, message: 'Bound to ' + target }
  })
  const { revision, diagnostics } = index.inspect(roots)
  return { revision, bindings, diagnostics }
}
