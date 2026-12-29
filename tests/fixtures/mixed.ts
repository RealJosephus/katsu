import { mixedSample } from './assets'
import { sampleStudioWithFolders } from './studio'
import { bindingPlugin, encodeBindings } from '../../src/formats/studio/bindings'
import { readStudio } from '../../src/formats/studio'
import { writeStudio } from '../../src/formats/studio/extension'
import { snapshot } from '../../src/io/patch'
import { memorySource } from '../../src/io/source'
import { sampleTimeline } from './timeline'
import { encode } from '@msgpack/msgpack'

export function samplePackages() {
  const { index, original, replacement, incomplete, tracks, dependency } = mixedSample()
  return [original, replacement, incomplete, tracks[0].resource]
    .map((ref) => index.get(ref.path)!)
    .concat(dependency)
}

export async function sampleMixed() {
  const { actors, tracks, original, replacement, incomplete } = mixedSample()
  const tree = sampleStudioWithFolders([
    { key: 12, name: 'Rowan', position: [-1, 0, 0] },
    { key: 13, name: 'Rowan', position: [1, 0, 0] },
    { key: 14, name: 'Prop' },
    { key: 15, name: 'Look at' },
  ])
  const scene = await readStudio(memorySource(tree))
  const value = encodeBindings(
    scene,
    {
      actors: actors.map(({ id, name }, i) => ({ id, name, node: 12 + i })),
      tracks: tracks.map((track) =>
        track.id === 'prop'
          ? { ...track, node: 14 }
          : track.id === 'gaze'
            ? { ...track, node: 15 }
            : track,
      ),
      choices: [original, replacement, incomplete],
      sources: samplePackages(),
    },
    [0, 0],
  )
  const timeline = encode([0, { sceneInfo: new TextDecoder().decode(sampleTimeline()) }])
  const base = await writeStudio(snapshot(new Blob([tree], { type: 'image/png' })), {
    plugin: { name: 'timeline', value: timeline },
  })
  return writeStudio(snapshot(base), { plugin: { name: bindingPlugin, value } })
}
