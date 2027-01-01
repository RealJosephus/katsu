import { assertOrigin, blobSource, span, type Origin, type Span } from './source'

export interface Replacement {
  readonly at: Span
  readonly data: Uint8Array<ArrayBuffer>
}

export interface Snapshot extends Origin {
  readonly blob: Blob
}

export function snapshot(blob: Blob): Snapshot {
  return Object.freeze({
    token: crypto.randomUUID(),
    version: crypto.randomUUID(),
    size: blob.size,
    blob,
  })
}

function ordered(source: Snapshot, edits: readonly Replacement[], resize = false) {
  if (source.size !== source.blob.size) throw new Error('Invalid snapshot length')
  const patches = [...edits].sort((a, b) => a.at.offset - b.at.offset)
  let end = 0
  for (const { at, data } of patches) {
    assertOrigin(source, at)
    span(source, at.offset, at.length)
    if (resize && (!at.length || !data.length)) throw new Error('Expected non-empty field spans')
    if (!resize && (data.length !== at.length || at.length === 0))
      throw new Error('Expected a non-empty fixed-width edit')
    if (at.offset < end) throw new Error('Overlapping fields at byte ' + at.offset)
    end = at.offset + at.length
  }
  return patches
}

/** Blob slices keep the source alive without expanding large, untouched payloads. */
export function patch(source: Snapshot, edits: readonly Replacement[]) {
  return assemble(source, ordered(source, edits))
}

/** Variable-width fields require the format writer to plan all enclosing
 * lengths and offsets. Keep ordinary scalar edits strictly fixed-width. */
export function spliceFields(source: Snapshot, edits: readonly Replacement[]) {
  return assemble(source, ordered(source, edits, true))
}

function assemble(source: Snapshot, sorted: readonly Replacement[]) {
  const parts: BlobPart[] = []
  let pos = 0
  for (const { at, data } of sorted) {
    if (pos < at.offset) parts.push(source.blob.slice(pos, at.offset))
    parts.push(data)
    pos = at.offset + at.length
  }
  parts.push(source.blob.slice(pos))
  return new Blob(parts, { type: source.blob.type })
}

// A byte mismatch is distinct from an I/O failure or an invalid edit plan.
export class PatchMismatch extends Error {}

/** Check the staged artifact against the original and the allowed field bytes.
 * This walks the entire output in bounded chunks, including opaque extensions.
 */
export async function verifyPatch(
  source: Snapshot,
  copy: Blob,
  edits: readonly Replacement[],
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  if (copy.size !== source.size)
    throw new PatchMismatch('Saved length changed from ' + source.size + ' to ' + copy.size)
  const patches = ordered(source, edits)
  const original = blobSource(source.blob, source.token, source.version)
  const staged = blobSource(copy)
  const chunk = 1024 * 1024
  let index = 0,
    changed = 0
  for (let offset = 0; offset < copy.size; offset += chunk) {
    const length = Math.min(chunk, copy.size - offset)
    const [before, after] = await Promise.all([
      original.read(offset, length, signal),
      staged.read(offset, length, signal),
    ])
    for (let i = 0; i < length; i++) {
      const absolute = offset + i
      const edit = patches[index]
      let expected = before[i]!
      if (edit && absolute >= edit.at.offset) {
        const local = absolute - edit.at.offset
        expected = edit.data[local]!
        if (local + 1 === edit.at.length) index++
      }
      if (after[i] !== expected)
        throw new PatchMismatch(
          'Unexpected output at byte ' +
            absolute +
            ' (expected ' +
            expected +
            ', read ' +
            after[i] +
            ')',
        )
      if (before[i] !== after[i]) changed++
    }
  }
  signal?.throwIfAborted()
  return changed
}
