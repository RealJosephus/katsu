import { changes, type Asset, type Workspace } from '../document/workspace'
import type { StudioRouteEdit } from '../formats/studio/extension'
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

/** Apply one route command to the selected instance. The worker verifies
 * the complete copy and recovers shifted fields before history can advance. */
export async function editStudioRoutes(
  workspace: Workspace,
  routes: readonly StudioRouteEdit[],
  signal: AbortSignal,
) {
  const item = workspace.selected
  if (!item || item.asset.format !== 'studio' || workspace.preview)
    throw new Error('Select a committed Studio scene to edit routes.')
  const intent = workspace.capture()
  const { source, name } = item.asset
  const { routeSession } = item
  const result = await run(
    { kind: 'editRoutes', source, name, routes, ...(routeSession && { routeSession }) },
    signal,
  )
  signal.throwIfAborted()
  if (!workspace.accepts(intent)) throw new Error('Document changed. Retry the route edit.')
  if (result.changed) workspace.commitStudioRoutes(result.asset, intent, result.session)
  return result.changed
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
  const summary = item.routeBase
    ? 'Size change ' + (copy.size - item.routeBase.size) + ' B'
    : difference
  return { name, size: copy.size, difference: summary }
}
