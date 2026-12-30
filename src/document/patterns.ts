import { tongueState } from '../formats/kk/patterns'
import { lookSetting } from '../formats/kk/tracking'
import { span } from '../io/source'
import type { Snapshot, Replacement } from '../io/patch'
import type { Field } from './workspace'

/** A card choice can own a dependent status byte, as with the mouth pattern. */
export function choicePatches(source: Snapshot, field: Field, value: number): Replacement[] {
  const byte = (offset: number, n: number) => ({
    at: span(source, offset, 1),
    data: Uint8Array.of(n),
  })
  if (field.look) {
    const { part, targetOffset, angleOffset } = field.look
    const { pattern, target, angle } = lookSetting(part, value)
    const data = new Uint8Array(4)
    new DataView(data.buffer).setFloat32(0, angle)
    return [
      byte(field.offset, pattern),
      byte(targetOffset, target),
      { at: span(source, angleOffset, 4), data },
    ]
  }
  const patches = [byte(field.offset, value)]
  if (field.tongueOffset !== undefined) patches.push(byte(field.tongueOffset, tongueState(value)))
  return patches
}
