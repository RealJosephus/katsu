import { readStudio, type StudioScene } from '../formats/studio'
import { routeAidPath, routePointPath } from '../formats/studio/routes'
import { locatePlugins } from '../formats/studio/plugins'
import {
  maxStudioResolverBytes,
  studioReferences,
  studioResolverPlugin,
  type StudioReference,
} from '../formats/studio/resolver'
import { studioTargets, readConstraintPlugin } from '../timeline/targets'
import {
  bindingPlugin,
  maxBindingBytes,
  readBindings,
  type SceneBindings,
} from '../formats/studio/bindings'
import { locatePlugin, verifyStudio, type StudioEdit } from '../formats/studio/extension'
import { blobSource, type ByteSource, type Span } from '../io/source'
import type { Snapshot } from '../io/patch'
import { isTimeScale, type Timeline, type TimelineTrack } from '../timeline'
import {
  readTimelinePlugin,
  writeTimelinePlugin,
  verifyTimelinePlugin,
  maxTimelinePluginBytes,
} from '../timeline/plugin'
import type { Field, Value, TrackLink } from './workspace'

async function loadConstraints(
  source: ByteSource,
  entry: Span | undefined,
  sections: string[],
  signal?: AbortSignal,
) {
  let constraints: ReturnType<typeof readConstraintPlugin> = []
  if (entry) {
    try {
      if (entry.length > 16 * 1024 * 1024) throw new RangeError('Oversized constraint plugin')
      constraints = readConstraintPlugin(await source.read(entry.offset, entry.length, signal))
      sections.push('Constraints ' + constraints.length)
    } catch (error) {
      signal?.throwIfAborted()
      sections.push(
        'Constraints preserved only · ' + (error instanceof Error ? error.message : String(error)),
      )
    }
  }
  return constraints
}

async function loadTimeline(source: ByteSource, entry: Span, signal?: AbortSignal) {
  if (entry.length > maxTimelinePluginBytes) throw new RangeError('Oversized Timeline plugin')
  return readTimelinePlugin(await source.read(entry.offset, entry.length, signal))
}

function reportRoutePaths(
  scene: StudioScene,
  tracks: readonly TimelineTrack[],
  constraints: ReturnType<typeof readConstraintPlugin>,
  sections: string[],
) {
  if (!scene.routeIndex.size) return
  let ordered: StudioScene['objects'] | undefined
  const affected = new Set<number>()
  function check(index: string | undefined, path: string | undefined) {
    if (path !== routePointPath && path !== routeAidPath) return
    if (index === undefined || !/^(?:0|[1-9]\d{0,9})$/.test(index)) return
    ordered ??= scene.objects.toSorted((a, b) => a.key - b.key)
    const object = ordered[Number(index)]
    if (object && (scene.routeIndex.get(object.key)?.count ?? 0) > 1) affected.add(object.key)
  }
  for (const { owner, attributes } of tracks)
    if (owner === 'Timeline') check(attributes.objectIndex, attributes.guideObjectPath)
  for (const row of constraints) {
    check(row.parentObjectIndex, row.parentPath)
    check(row.childObjectIndex, row.childPath)
  }
  for (const key of affected)
    sections.push(
      'Route ' + key + ' · Shared plugin paths reload on the start. The original point is unknown.',
    )
}

/** Load native records only on demand. A worker can return this data without the XML editor. */
export async function readSceneAnimation(source: ByteSource, signal?: AbortSignal) {
  const scene = await readStudio(source, signal)
  const plugins = await locatePlugins(
    source,
    scene,
    ['timeline', 'nodesConstraints', studioResolverPlugin],
    signal,
  )
  const entry = plugins.get('timeline')
  const sections: string[] = []
  const resolver = plugins.get(studioResolverPlugin)
  let references: ReadonlyMap<number, StudioReference> | null = new Map()
  if (resolver) {
    try {
      if (resolver.length > maxStudioResolverBytes) throw new Error('Oversized Studio resolver')
      references = studioReferences(
        await source.read(resolver.offset, resolver.length, signal),
        resolver.offset,
      )
    } catch (error) {
      signal?.throwIfAborted()
      // Unknown references cannot safely select a same-numbered base item.
      references = null
      sections.push(
        'Studio resolver preserved only · ' +
          (error instanceof Error ? error.message : String(error)),
      )
    }
  }
  let timeline: Timeline | undefined
  if (entry) {
    try {
      timeline = (await loadTimeline(source, entry, signal)).timeline
    } catch (error) {
      signal?.throwIfAborted()
      sections.push(
        'Timeline preserved only · ' + (error instanceof Error ? error.message : String(error)),
      )
    }
  }
  const constraints = await loadConstraints(
    source,
    plugins.get('nodesConstraints'),
    sections,
    signal,
  )
  reportRoutePaths(scene, timeline?.tracks ?? [], constraints, sections)
  return {
    objects: scene.objects,
    controlIndex: scene.controlIndex,
    itemIndex: scene.itemIndex,
    itemControlIndex: scene.itemControlIndex,
    routeIndex: scene.routeIndex,
    references,
    constraints,
    sections,
    tracks: timeline?.tracks ?? [],
    root: timeline?.root ?? {},
  }
}

async function links(
  source: ByteSource,
  scene: StudioScene,
  tracks: readonly TimelineTrack[],
  entry: Span | undefined,
  sections: string[],
  signal?: AbortSignal,
) {
  const constraints = await loadConstraints(source, entry, sections, signal)
  reportRoutePaths(scene, tracks, constraints, sections)
  const lookup = studioTargets({ sceneId: source.token, objects: scene.objects, constraints })
  return tracks.map((track): TrackLink => {
    const result = lookup.resolve(track)
    const { objectIndex, guideObjectPath, parameter } = track.attributes
    const ref = guideObjectPath ?? parameter
    const origin = [objectIndex === undefined ? '' : 'Index ' + objectIndex, ref]
      .filter(Boolean)
      .join(' · ')
    return {
      id: track.id,
      channel: track.owner + ' / ' + track.channel,
      keys: track.keys.length,
      source: origin || 'Scene',
      bound: result.status === 'bound',
      target:
        result.status === 'unbound'
          ? result.message
          : [
              result.target.objectKey === null ? '' : 'Object ' + result.target.objectKey,
              result.target.kind,
              result.target.path,
            ]
              .filter(Boolean)
              .join(' · '),
    }
  })
}

export function readTracks({ tracks, root }: Timeline, base = 0) {
  const timeScales = tracks.filter(isTimeScale)
  const fields = timeScales.flatMap((track) =>
    track.keys.map((key) => ({
      id: key.id,
      label:
        'Time scale · ' + key.sourceTime + ' s' + (timeScales.length > 1 ? ' · ' + track.id : ''),
      value: key.value!,
      offset: base + key.valueOffset!,
      unit: 'scale' as const,
    })),
  )
  const count = tracks.reduce((n, track) => n + track.keys.length, 0)
  return {
    timeScales,
    timelineRoot: root,
    fields,
    sections: ['Tracks ' + tracks.length, 'Keys ' + count, 'Time scale keys ' + fields.length],
  }
}

export async function inspectScene(source: ByteSource, signal?: AbortSignal) {
  const scene = await readStudio(source, signal)
  const sections = [
    'Objects ' + scene.objectCount,
    'Characters ' + scene.characterCount,
    'Separate extensions ' + scene.sidecars.length,
  ]
  const fields: Field[] = [...scene.fields]
  const timeScales: TimelineTrack[] = []
  let timelineRoot: Timeline['root'] | undefined
  let cast: SceneBindings | undefined
  let trackLinks: TrackLink[] = []
  if (scene.extension) {
    let plugins: Map<string, Span>
    try {
      plugins = await locatePlugins(
        source,
        scene,
        ['timeline', 'nodesConstraints', bindingPlugin],
        signal,
      )
    } catch (error) {
      signal?.throwIfAborted()
      sections.push(
        'KKEx preserved only · ' + (error instanceof Error ? error.message : String(error)),
      )
      plugins = new Map()
    }
    // Unknown plugin versions can still be preserved around independent camera edits.
    try {
      const entry = plugins.get('timeline')
      if (entry) {
        const { timeline, offset } = await loadTimeline(source, entry, signal)
        const result = readTracks(timeline, entry.offset + offset)
        timelineRoot = result.timelineRoot
        for (const field of result.fields) fields.push(field)
        sections.push(...result.sections)
        for (const track of result.timeScales) timeScales.push(track)
        trackLinks = await links(
          source,
          scene,
          timeline.tracks,
          plugins.get('nodesConstraints'),
          sections,
          signal,
        )
      } else if (scene.routeIndex.size && plugins.has('nodesConstraints')) {
        const constraints = await loadConstraints(
          source,
          plugins.get('nodesConstraints'),
          sections,
          signal,
        )
        reportRoutePaths(scene, [], constraints, sections)
      }
    } catch (error) {
      signal?.throwIfAborted()
      sections.push(
        'Timeline preserved only · ' + (error instanceof Error ? error.message : String(error)),
      )
    }
    try {
      const entry = plugins.get(bindingPlugin)
      if (entry) {
        if (entry.length > maxBindingBytes) throw new RangeError('Oversized binding record')
        cast = readBindings(
          await source.read(entry.offset, entry.length, signal),
          entry.offset,
          scene,
        )
        const choices = cast.choices.map(
          (ref) =>
            (ref.name ?? ref.path!) +
            ' · ' +
            ref.path +
            ' · v' +
            ref.version +
            ' · ' +
            ref.digest!.slice(0, 10),
        )
        for (const [index, actor] of cast.actors.entries()) {
          fields.push({
            id: 'binding/' + actor.id,
            label: actor.name + ' · Node ' + actor.node,
            value: cast.assignments[index]!,
            offset: cast.offset + 4 * index,
            encoding: 'u32le',
            choices,
          })
        }
        sections.push('External actors ' + cast.actors.length)
      }
    } catch (error) {
      signal?.throwIfAborted()
      sections.push(
        'Bindings preserved only · ' + (error instanceof Error ? error.message : String(error)),
      )
    }
  }
  return {
    format: 'studio' as const,
    version: 'Studio ' + scene.version,
    fields,
    sections,
    timeScales,
    ...(timelineRoot && { timelineRoot }),
    trackLinks,
    ...(cast && { cast }),
  }
}

async function pluginBytes(snapshot: Snapshot, signal?: AbortSignal) {
  const source = blobSource(snapshot.blob, snapshot.token, snapshot.version)
  const scene = await readStudio(source, signal)
  const entry = await locatePlugin(source, scene, 'timeline', signal)
  if (!entry || entry.length > maxTimelinePluginBytes)
    throw new Error('Missing or oversized Timeline plugin')
  return source.read(entry.offset, entry.length, signal)
}

function timeValues(values: ReadonlyMap<string, Value>) {
  const keys = new Map<string, number>()
  for (const [id, value] of values) {
    if (!id.startsWith('track/')) continue
    if (typeof value !== 'number') throw new Error('Expected a time scale at ' + id)
    keys.set(id, value)
  }
  return keys
}

export async function sceneChange(
  source: Snapshot,
  values: ReadonlyMap<string, Value>,
  signal?: AbortSignal,
): Promise<StudioEdit> {
  const previous = await pluginBytes(source, signal)
  const value = writeTimelinePlugin(previous, timeValues(values))
  return { plugin: { name: 'timeline', value, previous } }
}

export async function verifyScene(
  body: Snapshot,
  saved: Snapshot,
  values: ReadonlyMap<string, Value>,
  signal?: AbortSignal,
) {
  const previous = await pluginBytes(body, signal)
  const value = await pluginBytes(saved, signal)
  verifyTimelinePlugin(previous, value, timeValues(values))
  await verifyStudio(body, saved.blob, { plugin: { name: 'timeline', value, previous } }, signal)
}
