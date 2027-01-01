import { readMakerScripts } from '../assets/makerScripts'
import type { UnityDecoder } from '../assets/unity'
import { snapshot } from '../io/patch'
import type { ByteSource } from '../io/source'
import { inspectFile } from './files'
import { makerFields, makerPresets } from './maker'

/** Maker loads a separate reset character on entry. Its offsets belong to
 * the embedded PNG, never to the edited card or the compressed archive. */
export async function readMakerPreset(
  source: ByteSource,
  sex: 0 | 1,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const { script } = makerPresets[sex]
  const scripts = await readMakerScripts(source, [script], decode, signal)
  const file = new Blob([scripts.get(script)!.slice()], { type: 'image/png' })
  const preset = await inspectFile(snapshot(file), script + '.png', signal)
  makerFields(preset)
  if (preset.makerSex !== sex) throw new Error('Mismatched Maker preset')
  return preset
}
