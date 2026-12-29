import { readStudio } from '../formats/studio'
import {
  bindingPlugin,
  maxBindingBytes,
  readBindings,
  type SceneBindings,
} from '../formats/studio/bindings'
import { locatePlugin, verifyStudio, type StudioEdit } from '../formats/studio/extension'
import { blobSource, type ByteSource } from '../io/source'
import type { Snapshot } from '../io/patch'
import { isTimeScale, type TimelineTrack } from '../timeline'
import {
  readTimelinePlugin,
  writeTimelinePlugin,
  verifyTimelinePlugin,
  maxTimelinePluginBytes,
} from '../timeline/plugin'
import type { Field, Value } from './workspace'

export function readTracks(tracks: readonly TimelineTrack[], base = 0) {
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
  let cast: SceneBindings | undefined
  if (scene.extension) {
    // Unknown plugin versions can still be preserved around independent camera edits.
    try {
      const entry = await locatePlugin(source, scene, 'timeline', signal)
      if (entry) {
        if (entry.length > maxTimelinePluginBytes) throw new RangeError('Oversized Timeline plugin')
        const raw = await source.read(entry.offset, entry.length, signal)
        const { timeline, offset } = readTimelinePlugin(raw)
        const result = readTracks(timeline.tracks, entry.offset + offset)
        for (const field of result.fields) fields.push(field)
        sections.push(...result.sections)
        for (const track of result.timeScales) timeScales.push(track)
      }
    } catch (error) {
      signal?.throwIfAborted()
      sections.push(
        'Timeline preserved only · ' + (error instanceof Error ? error.message : String(error)),
      )
    }
    try {
      const entry = await locatePlugin(source, scene, bindingPlugin, signal)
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
