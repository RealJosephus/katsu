import { inspectFile, prepareCopy } from '../document/files'
import type { Edit } from '../document/workspace'
import { blobSource, readSpans, span, type Span } from '../io/source'
import type { Snapshot } from '../io/patch'

export type Request =
  | { kind: 'digest'; file: Blob }
  | { kind: 'open'; source: Snapshot; name: string }
  | { kind: 'copy'; source: Snapshot; edits: readonly Edit[] }
  | { kind: 'read'; source: Snapshot; range: Span }

export async function execute(request: Request) {
  if (request.kind === 'digest') {
    if (request.file.size > 64 * 1024 * 1024) throw new RangeError('Link files up to 64 MiB.')
    const bytes = await request.file.arrayBuffer()
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    const digest = Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
    return { kind: request.kind, digest }
  }
  const { source } = request
  switch (request.kind) {
    case 'open':
      return { kind: request.kind, asset: await inspectFile(source, request.name, undefined, true) }
    case 'copy':
      return { kind: request.kind, ...(await prepareCopy(source, request.edits)) }
    case 'read': {
      if (request.range.length > 4096) throw new RangeError('Select at most 4096 bytes.')
      const reader = blobSource(source.blob, source.token, source.version)
      const bytes = await readSpans(reader, [request.range])
      return { kind: request.kind, range: span(source, request.range.offset, bytes.length), bytes }
    }
  }
}

export type Response = Awaited<ReturnType<typeof execute>> | { kind: 'error'; message: string }
