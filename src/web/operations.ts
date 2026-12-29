import { inspectFile, prepareCopy } from '../document/files'
import type { Edit } from '../document/workspace'
import { blobSource, readSpans, span, type Span } from '../io/source'
import type { Snapshot } from '../io/patch'

export type Request =
  | { kind: 'open'; source: Snapshot; name: string }
  | { kind: 'copy'; source: Snapshot; edits: readonly Edit[] }
  | { kind: 'read'; source: Snapshot; range: Span }

export async function execute(request: Request) {
  const { source } = request
  switch (request.kind) {
    case 'open':
      return { kind: request.kind, asset: await inspectFile(source, request.name) }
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
