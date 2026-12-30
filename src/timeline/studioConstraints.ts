import type { studioMotion } from './studio'
import type { StudioTarget } from './targets'
import type { WorldLink } from './world'
import { checkedFloat, numberText, type Attributes } from './xml'
import type { Vector } from '../assets/transforms'

function decode(attributes: Attributes) {
  function flag(key: string) {
    const value = attributes[key]
    if (value === 'true' || value === '1') return true
    if (value === 'false' || value === '0') return false
    throw new Error('Invalid constraint flag ' + key)
  }
  function component(key: string) {
    const value = numberText(attributes[key] ?? '')
    if (value === null) throw new Error('Invalid constraint offset ' + key)
    return checkedFloat(value)
  }
  function vector(key: string): Vector {
    return [component(key + 'X'), component(key + 'Y'), component(key + 'Z')]
  }
  const position = flag('position'),
    rotation = flag('rotation'),
    scale = flag('scale')
  if (!position && !rotation && !scale) throw new Error('No constraint channels')
  const result = {
    enabled: flag('enabled'),
    ...(position && { positionOffset: vector('positionOffset') }),
    ...(rotation && {
      rotationOffset: [...vector('rotationOffset'), component('rotationOffsetW')] as const,
    }),
    ...(scale && { scaleOffset: vector('scaleOffset'), scaleMode: 'projected' as const }),
  }
  if (result.rotationOffset && !Math.hypot(...result.rotationOffset))
    throw new Error('Invalid constraint rotation')
  return result
}

/** Use the actual mounted transform for each endpoint, including work and gaze controls. */
export function studioConstraints(
  { endpoints, targets }: Pick<ReturnType<typeof studioMotion>, 'endpoints' | 'targets'>,
  resolve: (target: StudioTarget) => string | undefined,
) {
  const ids = new Map<number, number>()
  const gates = new Map<string, string>()
  for (const { loadId } of endpoints)
    if (loadId !== null) ids.set(loadId, (ids.get(loadId) ?? 0) + 1)
  for (const target of targets.values())
    if (target.kind === 'constraint') gates.set(target.path, target.id)
  const links: WorldLink[] = []
  const issues: { index: number; loadId: number | null; reason: string }[] = []
  for (const [index, row] of endpoints.entries()) {
    const { loadId, parent, child, attributes } = row
    function issue(reason: string) {
      issues.push({ index, loadId, reason })
    }
    if (loadId === null) {
      issue('Invalid constraint ID')
      continue
    }
    if (ids.get(loadId) !== 1) {
      issue('Duplicate constraint ID')
      continue
    }
    if (parent.status === 'unbound') {
      issue(parent.message)
      continue
    }
    if (child.status === 'unbound') {
      issue(child.message)
      continue
    }
    const source = resolve(parent.target),
      target = resolve(child.target)
    if (!source || !target) {
      issue(!source ? 'Unbound parent transform' : 'Unbound child transform')
      continue
    }
    const gate = gates.get(String(loadId))
    try {
      links.push({
        id: 'nodesConstraints/' + loadId,
        owner: 'NodesConstraints',
        source,
        target,
        priority: index,
        ...decode(attributes),
        ...(gate && { gate }),
      })
    } catch (error) {
      issue(error instanceof Error ? error.message : String(error))
    }
  }
  return { links, issues }
}

type Channel = 'position' | 'rotation' | 'scale'

export interface StudioExpressions {
  /** Registry snapshot when Update counted active expression components. */
  readonly registered: Iterable<{ readonly enabled: boolean; readonly activeInHierarchy: boolean }>
  /** All completed LateUpdate callbacks, including unregistered components. */
  readonly completed: number
}

/** The native postfix increments before comparing. Once the count is reached,
 * further callbacks do not undo or repeat the expression pass. */
export function studioConstraintPass({
  registered,
  completed,
}: StudioExpressions): 'expressions' | 'guides' {
  if (!Number.isSafeInteger(completed) || completed < 0)
    throw new RangeError('Invalid expression callback count')
  let count = 0
  for (const component of registered) if (component.enabled && component.activeInHierarchy) count++
  return count > 0 && completed >= count ? 'expressions' : 'guides'
}

/** Before expressions, a link needs at least one registered guide. Transform-only
 * targets accept all channels, while a target guide filters its disabled axes. */
export function studioGuideLinks(
  links: readonly WorldLink[],
  guides: ReadonlyMap<string, readonly Channel[]>,
) {
  const suppressed: { id: string; axis: Channel; reason: 'no-guide' | 'disabled-axis' }[] = []
  const active: WorldLink[] = []
  for (const link of links) {
    const target = guides.get(link.target)
    const missing = !target && !guides.has(link.source)
    const { positionOffset, rotationOffset, scaleOffset, ...fields } = link
    const allowed = (axis: Channel) => {
      if (!missing && (!target || target.includes(axis))) return true
      suppressed.push({ id: link.id, axis, reason: missing ? 'no-guide' : 'disabled-axis' })
      return false
    }
    const position = positionOffset && allowed('position') ? positionOffset : undefined
    const rotation = rotationOffset && allowed('rotation') ? rotationOffset : undefined
    const scale = scaleOffset && allowed('scale') ? scaleOffset : undefined
    if (position || rotation || scale)
      active.push({
        ...fields,
        ...(position && { positionOffset: position }),
        ...(rotation && { rotationOffset: rotation }),
        ...(scale && { scaleOffset: scale, scaleToGuide: true }),
      })
  }
  return { links: active, suppressed }
}
