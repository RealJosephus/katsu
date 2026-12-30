import type { MotionTrack } from './motion'
import { binary32 } from './animator'
import { speedIntegral } from './integral'
import { enabled } from './playback'
import { propertySampler, type Property } from './property'
import { studioTargets, type StudioTarget, type StudioTargets } from './targets'
import { checkedFloat, isTimeScale, numberText, type TimelineKey, type TimelineTrack } from './xml'

type Domain = 'vector' | 'rotation' | 'scalar' | 'choice' | 'switch'

// Only decode properties whose target and interpolation rule are both known.
function domain(target: StudioTarget): Domain {
  switch (target.channel) {
    case 'guideObjectPos':
    case 'guideObjectScale':
    case 'cameraOPos':
    case 'cameraPos':
    case 'bonePos':
    case 'boneScale':
    case 'leftBoobGravity':
    case 'rightBoobGravity':
    case 'leftBoobForce':
    case 'rightBoobForce':
      return 'vector'
    case 'guideObjectRot':
    case 'cameraORot':
    case 'cameraRot':
    case 'boneRot':
      return 'rotation'
    case 'cameraOZoom':
    case 'cameraFOV':
    case 'characterEyesOpen':
    case 'characterMouthOpen':
    case 'blush':
    case 'itemAlpha':
    case 'objectAnimationSpeed':
      return 'scalar'
    case 'characterEyes':
    case 'characterMouth':
      return 'choice'
    case 'constraintEnabled':
    case 'objectEnabled':
    case 'leftBoobEnabled':
    case 'rightBoobEnabled':
      return 'switch'
    default:
      throw new Error('Unsupported interpolation for ' + target.channel)
  }
}

function readValue(key: TimelineKey, type: Domain): Property {
  function component(field: string) {
    const text = key.attributes[field]
    const value = text === undefined ? null : numberText(text)
    if (value === null) throw new Error('Invalid ' + field + ' at ' + key.id)
    return checkedFloat(value)
  }
  switch (type) {
    case 'switch': {
      const value = key.attributes.value
      if (value === 'true' || value === '1') return true
      if (value === 'false' || value === '0') return false
      throw new Error('Invalid switch at ' + key.id)
    }
    case 'choice': {
      const value = component('value')
      if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647)
        throw new Error('Invalid choice at ' + key.id)
      return value
    }
    case 'scalar':
      return component('value')
    case 'vector':
      return [component('valueX'), component('valueY'), component('valueZ')]
    case 'rotation':
      return [component('valueX'), component('valueY'), component('valueZ'), component('valueW')]
  }
}

function bind(track: TimelineTrack, target: StudioTarget): MotionTrack {
  const type = domain(target)
  const step = type === 'choice' || type === 'switch'
  const keys = track.keys.map((key) => ({
    id: key.id,
    time: key.time,
    sourceTime: key.sourceTime,
    value: readValue(key, type),
    curve: key.curve,
  }))
  let native: ReturnType<typeof propertySampler> | undefined
  return {
    id: track.id,
    owner: track.owner,
    target: target.id,
    priority: 0,
    group: target.kind,
    enabled: enabled(track.attributes),
    stage:
      track.owner === 'KKPE' && (target.kind === 'head' || target.kind === 'body')
        ? 'override'
        : 'target',
    mode: step ? 'step' : 'replace',
    sample: propertySampler(keys, step),
    timelineSample(time) {
      native ??= propertySampler(
        keys.map((key) => ({
          ...key,
          time: binary32(Math.fround(Number(key.sourceTime))),
        })),
        step,
      )
      return native(time)
    },
    ...(track.channel === 'objectAnimationSpeed' && { integral: speedIntegral(track.keys) }),
  }
}

/** Rebind on rig replacement. Keep unsupported and orphaned records for repair and writeback. */
export function studioMotion(source: readonly TimelineTrack[], input: StudioTargets) {
  const lookup = studioTargets(input)
  const targets = new Map<string, StudioTarget>()
  const tracks: MotionTrack[] = []
  const issues: { track: TimelineTrack; reason: string }[] = []
  for (const track of source) {
    if (isTimeScale(track)) continue
    const resolved = lookup.resolve(track)
    if (resolved.status === 'unbound') {
      issues.push({ track, reason: resolved.message })
      continue
    }
    const { target } = resolved
    try {
      tracks.push(bind(track, target))
      targets.set(track.id, target)
    } catch (error) {
      issues.push({ track, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  const hasActors = input.objects.some((object) => object.kind === 0)
  return {
    sceneId: input.sceneId,
    hasActors,
    tracks,
    targets,
    issues,
    endpoints: lookup.constraints,
  }
}
