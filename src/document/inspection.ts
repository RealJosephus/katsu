import { assertOrigin, blobSource, memorySource, smallFileLimit } from '../io/source'
import type { Asset } from './workspace'
import { sha256 } from '../io/digest'

// Reuse a complete snapshot for navigation only after verifying the working copy.
// Saving and explicit ZIP verification always reopen the original file.
export async function inspectionReader(source: Asset['source'], inspection: Asset['inspection']) {
  if (!inspection) return blobSource(source.blob, source.token, source.version)
  const { range, bytes } = inspection
  assertOrigin(source, range)
  if (
    range.offset !== 0 ||
    range.length !== source.size ||
    bytes.length !== source.size ||
    bytes.length > smallFileLimit
  ) {
    throw new Error('Invalid inspection window. Reopen the file to continue.')
  }
  // Both consumers snapshot synchronously before control is returned to the caller.
  const reader = memorySource(bytes, source.token, source.version)
  if ((await sha256(bytes)) !== inspection.digest)
    throw new Error('Inspection digest mismatch. Reopen the file to continue.')
  return reader
}
