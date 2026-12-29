import { inspectFile, prepareCopy } from '../document/files'
import type { Edit } from '../document/workspace'
import { blobSource, readSpans, span, type Span } from '../io/source'
import { snapshot, type Snapshot } from '../io/patch'
import { readZipDirectory } from '../assets/zip'
import { copyZipEntry, readZipEntry } from '../assets/zipContent'

export type Request =
  | { kind: 'digest'; file: Blob }
  | { kind: 'open'; source: Snapshot; name: string }
  | { kind: 'member' | 'checkMember'; source: Snapshot; ordinal: number; offset: number }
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
    case 'member':
    case 'checkMember': {
      const archive = blobSource(source.blob, source.token, source.version)
      const entry = (await readZipDirectory(archive)).entries[request.ordinal]
      if (!entry || entry.localOffset !== request.offset)
        throw new Error('ZIP member changed. Reopen this archive.')
      if (request.kind === 'checkMember') {
        const checked = await copyZipEntry(archive, entry, new WritableStream(), {
          maxBytes: entry.size,
        })
        return { kind: request.kind, ...checked }
      }
      const bytes = await readZipEntry(archive, entry)
      const name = entry.name.split(/[\\/]/).at(-1)!
      const asset = await inspectFile(snapshot(new Blob([bytes])), name, undefined, true)
      return {
        kind: request.kind,
        asset: {
          ...asset,
          sections: [
            ...asset.sections,
            'ZIP entry ' + (request.ordinal + 1) + ' · ' + entry.name + ' · CRC-32 verified',
          ],
        },
      }
    }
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
