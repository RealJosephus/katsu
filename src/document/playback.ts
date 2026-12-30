import { createPlayback, type ClockSource } from '../timeline/playback'
import type { Workspace } from './workspace'

/** Follow one scene instance through previews and history, independently of selection. */
export function documentPlayback(workspace: Workspace, id: string) {
  function current() {
    const item = workspace.items.find((item) => item.id === id)
    if (!item || (item.asset.format !== 'timeline' && item.asset.format !== 'studio'))
      throw new Error('Missing playback document')
    const preview = workspace.preview
    const edit =
      preview?.intent.selected === id && preview.field.unit === 'scale'
        ? { field: preview.field.id, value: preview.value }
        : undefined
    return { item, edit, revision: workspace.revision }
  }

  function source({ item, edit }: ReturnType<typeof current>): ClockSource {
    const values = new Map(item.writes.map(({ field, value }) => [field, value]))
    if (edit) values.set(edit.field, edit.value)
    const { timelineRoot, timeScales = [] } = item.asset
    return {
      ...(timelineRoot && { timelineRoot }),
      timeScales: timeScales.map((track) => ({
        ...track,
        keys: track.keys.map((key) => {
          const value = values.get(key.id)
          if (value === undefined) return key
          if (typeof value !== 'number') throw new Error('Invalid time scale edit')
          return { ...key, value }
        }),
      })),
    }
  }

  let state = current()
  const playback = createPlayback(source(state))
  // Check again when a readback completes. Undo and redo can return to the same item.
  return () => {
    const next = current()
    if (
      next.revision !== state.revision ||
      next.item !== state.item ||
      next.edit?.field !== state.edit?.field ||
      !Object.is(next.edit?.value, state.edit?.value)
    ) {
      playback.revise(source(next))
      state = next
    }
    return playback
  }
}
