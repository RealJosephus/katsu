import { span, subspan, type ByteSource, type Span } from '../../io/source'
import type { SavedTarget } from './controls'
import { SceneReader } from './reader'

// All points use the same prefab names. Both native plugins reload these
// relative paths through Transform.Find, which resolves the start only.
export const routePointPath = 'p_RoutePoint'
export const routeAidPath = routePointPath + '/Aid'

export interface StudioRouteIndex {
  readonly key: number
  readonly version: string
  readonly count: number
  /** Count and point records, excluding the preceding children and following settings. */
  readonly pointData: Span
  readonly active: boolean
  readonly loop: boolean
  readonly visibleLine: boolean
  readonly orient: number
  readonly color: readonly [number, number, number, number]
}

export interface StudioRoutePoint extends SavedTarget {
  readonly range: Span
  readonly speed: number
  readonly easeType: number
  /** The 1.0.3 loader consumes this byte without assigning it to the point. */
  readonly legacyByte: number | null
  readonly connection: number
  readonly aid: (SavedTarget & { readonly initialized: boolean }) | null
  readonly link: boolean
}

export interface StudioRouteControls extends StudioRouteIndex {
  readonly points: readonly StudioRoutePoint[]
}

export function pointBytes(version: string) {
  switch (version) {
    case '1.0.0':
      return 48 // Key, changeAmount, speed and easing
    case '1.0.3':
      return 49
    case '1.0.4.2':
      return 94 // Connection, auxiliary target and two flags
    default:
      throw new Error('Unsupported Studio route version ' + version)
  }
}

async function routeColor(r: SceneReader): Promise<StudioRouteIndex['color']> {
  const values = await r.vector()
  function channel(key: string) {
    if (!Object.hasOwn(values, key)) return 0
    const n: unknown = Reflect.get(values, key)
    if (typeof n !== 'number' || !Number.isFinite(Math.fround(n))) r.fail('Invalid route color')
    return Math.fround(n)
  }
  return [channel('r'), channel('g'), channel('b'), channel('a')]
}

export async function indexRoute(
  r: SceneReader,
  key: number,
  version: string,
): Promise<StudioRouteIndex> {
  const start = r.offset
  const count = await r.count(pointBytes(version))
  for (let i = 0; i < count; i++) {
    await r.target()
    r.skip(8)
    if (version === '1.0.4.2') {
      r.skip(4)
      await r.target()
      await r.flags(2)
    } else if (version === '1.0.3') r.skip(1)
  }
  const pointData = span(r.source, start, r.offset - start)
  const flags = version !== '1.0.0'
  return {
    key,
    version,
    count,
    pointData,
    active: flags ? await r.flags() : false,
    loop: flags ? await r.flags() : true,
    visibleLine: flags ? await r.flags() : true,
    orient: version === '1.0.4.2' ? await r.int() : 0,
    color: version === '1.0.4.2' ? await routeColor(r) : [0, 0, 1, 1],
  }
}

/** Decode the saved values before any guide axis filtering or path initialization. */
export async function readRouteControls(
  source: ByteSource,
  index: StudioRouteIndex,
  signal?: AbortSignal,
): Promise<StudioRouteControls> {
  const r = SceneReader.within(source, index.pointData, signal)
  const stride = pointBytes(index.version)
  const count = await r.count(stride)
  if (count !== index.count || count > 65536 || r.remaining !== count * stride)
    r.fail('Invalid Studio route point count')
  const points: StudioRoutePoint[] = []
  const extended = index.version === '1.0.4.2'
  for (let i = 0; i < count; i++) {
    const range = subspan(index.pointData, r.offset, stride)
    points.push({
      range,
      ...(await r.savedTarget()),
      speed: await r.float(),
      easeType: await r.int(),
      legacyByte: index.version === '1.0.3' ? (await r.take(1)).getUint8(0) : null,
      connection: extended ? await r.int() : 0,
      aid: extended ? { ...(await r.savedTarget()), initialized: await r.flags() } : null,
      link: extended ? await r.flags() : false,
    })
  }
  if (r.remaining) r.fail('Unexpected Studio route data')
  return { ...index, points }
}
