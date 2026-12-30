import { tongueState } from '../formats/kk/patterns'
import { span } from '../io/source'
import type { Snapshot, Replacement } from '../io/patch'
import type { Field } from './workspace'

/** One document field owns the pattern and any dependent status byte. */
export function patternPatches(source: Snapshot, field: Field, value: number): Replacement[] {
  const byte = (offset: number, n: number) => ({
    at: span(source, offset, 1),
    data: Uint8Array.of(n),
  })
  const patches = [byte(field.offset, value)]
  if (field.tongueOffset !== undefined) patches.push(byte(field.tongueOffset, tongueState(value)))
  return patches
}
