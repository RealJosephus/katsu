import type { StudioScene } from './index'

interface KeyPair {
  readonly key: number
  readonly aidKey: number
}

/** Live Studio reservations absent from the file. A fresh open intentionally
 * drops these. An undo or a second command in the same workspace must not. */
export interface StudioRouteSession {
  readonly reserved: readonly number[]
  readonly starts: ReadonlyMap<number, KeyPair>
  /** Opaque plugins survived byte-for-byte, but may have private point references. */
  readonly unverifiedPlugins: readonly string[]
}

export class RouteKeys {
  private readonly taken = new Set<number>()
  private readonly reserved = new Set<number>()
  private readonly starts = new Map<number, KeyPair>()
  private cursor = 0

  claim(key: number) {
    if (!Number.isInteger(key) || key < 0 || key > 0x7fffffff || this.taken.has(key))
      throw new Error('Invalid or duplicate Studio control key ' + key)
    if (this.taken.size >= 1_000_000) throw new RangeError('Studio key table exceeds editing limit')
    this.taken.add(key)
  }

  private take(runtime: boolean) {
    while (this.taken.has(this.cursor)) this.cursor++
    const key = this.cursor++
    this.claim(key)
    if (runtime) this.reserved.add(key)
    return key
  }

  /** Studio constructs missing auxiliary targets and starts after loading
   * the complete object dictionary, before accepting any edit. */
  load(scene: StudioScene, session: StudioRouteSession | undefined) {
    if (session) {
      for (const key of session.reserved) {
        this.claim(key)
        this.reserved.add(key)
      }
      const seen = new Set<number>()
      for (const [route, pair] of session.starts) {
        if (scene.routeIndex.get(route)?.count !== 0) throw new Error('Stale Studio route start')
        for (const key of [pair.key, pair.aidKey]) {
          if (!this.reserved.has(key) || seen.has(key))
            throw new Error('Invalid Studio route start')
          seen.add(key)
        }
        this.starts.set(route, pair)
      }
      return
    }
    for (const object of scene.objects) {
      const route = scene.routeIndex.get(object.key)
      if (!route) continue
      if (!route.count)
        this.starts.set(route.key, { key: this.take(true), aidKey: this.take(true) })
      else if (route.version !== '1.0.4.2') {
        for (let i = 0; i < route.count; i++) this.take(true)
      }
    }
  }

  start(route: number, extended: boolean) {
    const pair = this.starts.get(route)
    if (!pair) throw new Error('Missing Studio route start')
    this.starts.delete(route)
    this.reserved.delete(pair.key)
    if (extended) this.reserved.delete(pair.aidKey)
    return pair
  }

  add(extended: boolean) {
    return { key: this.take(false), aidKey: this.take(!extended) }
  }

  remove(key: number, aidKey: number | null) {
    // Deleting through the tree releases only the point's key. Both guides
    // disappear, but the auxiliary key remains occupied until a reload.
    this.taken.delete(key)
    this.cursor = Math.min(this.cursor, key)
    if (aidKey !== null) this.reserved.add(aidKey)
  }

  session(unverifiedPlugins: readonly string[]): StudioRouteSession {
    return { reserved: [...this.reserved], starts: this.starts, unverifiedPlugins }
  }
}
