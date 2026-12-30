import type { Quaternion, Vector } from '../assets/transforms'
import {
  routeAidPath,
  routePointPath,
  type StudioRouteControls,
  type StudioRoutePoint,
} from '../formats/studio/routes'
import { studioRotation, type StudioBranch, type StudioMount } from './studioRig'

const origin: Vector = [0, 0, 0]
const unit: Vector = [1, 1, 1]
const identity: Quaternion = [0, 0, 0, 1]

export interface StudioRouteGuide {
  /** An empty saved path gets a runtime start point without allocating a file key. */
  readonly source: StudioRoutePoint | null
  readonly point: StudioMount
  readonly aid: StudioMount
  readonly initialized: boolean
  readonly linked: boolean
  readonly speed: number
  readonly easeType: number
  readonly connection: number
}

function routeGuide(
  root: StudioMount,
  index: number,
  source: StudioRoutePoint | null,
): StudioRouteGuide {
  const first = index === 0
  const parent = root.id
  function address(path: string) {
    return first ? { address: { ...root.address!, kind: 'routeStart' as const, path } } : {}
  }
  const rotation = source ? studioRotation(source.rotation) : identity
  const position = first || !source ? origin : source.position
  const point: StudioMount = {
    id: parent + '/route/point/' + index,
    ...address(routePointPath),
    parent,
    position,
    rotation: first ? rotation : identity,
    scale: unit,
    worldScale: unit,
    localGuide: first ? ['rotation'] : ['position'],
    guideOnly: {
      ...(first ? { position: source?.position ?? origin } : { rotation }),
      scale: source?.scale ?? unit,
    },
  }

  const saved = source?.aid
  const curve = source?.connection === 1
  // LoadPoint initializes the connection immediately after appending the point.
  // The next point at this instant wraps to the start, even in an open path.
  const initialize = curve && !saved?.initialized
  const [x, y, z] = position
  const aid: StudioMount = {
    id: point.id + '/aid',
    ...address(routeAidPath),
    parent: point.id,
    position: initialize ? (first ? origin : [-x / 2, -y / 2, -z / 2]) : (saved?.position ?? unit),
    rotation: identity,
    scale: unit,
    worldScale: unit,
    localGuide: ['position'],
    guideOnly: {
      rotation: saved ? studioRotation(saved.rotation) : identity,
      scale: saved?.scale ?? unit,
    },
  }
  return {
    source,
    point,
    aid,
    initialized: initialize || saved?.initialized === true,
    linked: curve && source?.link === true,
    speed: source?.speed ?? 2,
    easeType: source?.easeType ?? 21,
    connection: source?.connection ?? 0,
  }
}

/** Rebuild the guide hierarchy without changing the saved path or its hidden keys. */
export function studioRouteGuides(root: StudioMount, controls: StudioRouteControls) {
  if (root.address?.kind !== 'root' || root.address.objectKey !== controls.key)
    throw new Error('Stale Studio route controls')
  if (controls.points.length !== controls.count) throw new Error('Incomplete Studio route controls')
  return controls.points.length
    ? controls.points.map((source, i) => routeGuide(root, i, source))
    : [routeGuide(root, 0, null)]
}

export interface StoppedStudioRoute extends StudioBranch {
  readonly points: readonly StudioRouteGuide[]
  readonly childRoot: StudioMount
}

/** A saved idle route or an explicit Stop(true) places children at the first guide. */
export function studioStoppedRoute(
  root: StudioMount,
  controls: StudioRouteControls,
  action: 'load' | 'reset' = 'load',
): StoppedStudioRoute {
  if (controls.active && action !== 'reset')
    throw new Error('Active Studio route requires playback')
  const points = studioRouteGuides(root, controls)
  const start = points[0]!.point
  const childRoot: StudioMount = {
    id: root.id + '/route/children',
    followStart: start.id,
    parent: root.id,
    position: start.position,
    rotation: start.rotation,
    scale: unit,
  }
  const mounts = points.flatMap(({ point, aid }) => [point, aid])
  mounts.push(childRoot)
  return { points, childRoot, mounts, attachments: new Map([[null, childRoot.id]]) }
}
