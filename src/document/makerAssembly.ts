import { supportsMakerVersion } from './maker'
import { readCard } from '../formats/kk'
import { PatchMismatch, verifyPatch, type Snapshot, type Replacement } from '../io/patch'
import { blobSource, span } from '../io/source'

/** Reread both snapshots. The reference assembly can resolve all 96 shape
 * controls live. Everything else, including unknown plugin data and the
 * original thumbnail, must still belong to that exact source. */
export async function matchesMakerAssembly(
  reference: Snapshot,
  candidate: Snapshot,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  if (reference.size !== candidate.size) return false
  const read = (file: Snapshot) => readCard(blobSource(file.blob, file.token, file.version), signal)
  const [before, after] = await Promise.all([read(reference), read(candidate)])
  if (
    before.sex === undefined ||
    before.sex !== after.sex ||
    !supportsMakerVersion(before.version) ||
    before.version !== after.version ||
    before.fields.length !== 96 ||
    after.fields.length !== 96
  )
    return false

  const edits: Replacement[] = []
  for (const [index, field] of before.fields.entries()) {
    const current = after.fields[index]!
    if (current.id !== field.id || current.offset !== field.offset) return false
    if (Object.is(current.value, field.value)) continue
    const data = new Uint8Array(4)
    new DataView(data.buffer).setFloat32(0, current.value)
    edits.push({ at: span(reference, field.offset, 4), data })
  }
  try {
    await verifyPatch(reference, candidate.blob, edits, signal)
    return true
  } catch (error) {
    if (error instanceof PatchMismatch) return false
    throw error
  }
}
