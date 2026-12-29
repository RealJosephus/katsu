import { changes, type Asset, type Workspace } from '../document/workspace'
import { snapshot } from '../io/patch'
import { copyName, download, run } from './client'

/** Apply one batch to the original selection, even if the files take different times to read. */
export async function openFiles(workspace: Workspace, files: readonly File[], signal: AbortSignal) {
  const intent = workspace.capture()
  const loaded: Asset[] = []
  const errors: { file: File; cause: unknown }[] = []
  for (const file of [...files]) {
    try {
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      loaded.push(asset)
    } catch (cause) {
      signal.throwIfAborted()
      errors.push({ file, cause })
    }
  }
  signal.throwIfAborted()
  workspace.add(loaded, intent)
  return { loaded, errors }
}

export async function replaceFile(workspace: Workspace, file: File, signal: AbortSignal) {
  const intent = workspace.capture()
  if (!workspace.selected) throw new Error('Select an instance to replace.')
  const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
  signal.throwIfAborted()
  workspace.replace(asset, intent)
}

export async function saveCopy(workspace: Workspace, signal: AbortSignal) {
  const item = workspace.selected
  if (!item || workspace.preview) throw new Error('Select a committed document to save.')
  const intent = workspace.capture()
  const { copy, difference } = await run(
    { kind: 'copy', source: item.asset.source, edits: changes(item) },
    signal,
  )
  signal.throwIfAborted()
  if (!workspace.accepts(intent))
    throw new Error('Document changed. Save the current revision again.')
  const name = copyName(item.asset.name, item.asset.format)
  download(copy, name)
  return { name, size: copy.size, difference }
}
