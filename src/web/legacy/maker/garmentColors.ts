import { bindGarmentColors, type GarmentSlot } from '../../../document/makerGarmentColors'
import type { MakerTexture } from '../../../assets/makerTextures'
import type { Asset, Workspace } from '../../../document/workspace'
import type { MakerMesh, createMakerRenderer } from '../../../gpu/maker'
import type { MakerGarmentDye, MakerGarmentSource } from '../../../scene/makerGarmentBase'

export interface GarmentBinding extends GarmentSlot {
  readonly mesh: number
  readonly surface: number
}

type Renderer = Pick<Awaited<ReturnType<typeof createMakerRenderer>>, 'updateGarment'>

export function bindPreviewGarments(
  asset: Asset,
  workspace: Workspace,
  meshes: readonly MakerMesh[],
  targets: readonly GarmentBinding[],
  patterns?: ReadonlyMap<number, MakerTexture | null>,
) {
  const images = patterns && new Map(patterns)
  if (images)
    for (const [id, image] of images)
      if (id === 0 ? image !== null : !image) throw new Error('Invalid Maker pattern image ' + id)
  const colors = bindGarmentColors(asset, targets, images && new Set(images.keys()))
  let current = colors.select(workspace)
  type Colors = typeof current
  const assigned = new Set<string>()
  const resolved = meshes.slice()
  const updates = targets.map(({ mesh, surface }, index) => {
    const key = mesh + '/' + surface
    const model = resolved[mesh]
    const original = model?.surfaces[surface]
    const garment = original?.garment
    const base = garment?.base
    if (
      !model ||
      !original ||
      !garment ||
      !base ||
      assigned.has(key) ||
      !Number.isInteger(mesh) ||
      !Number.isInteger(surface)
    )
      throw new Error('Missing or ambiguous Maker garment surface')
    assigned.add(key)
    const groups = colors.groups[index]!
    const paint = (values: Colors): MakerGarmentSource => {
      const dye = (i: number): MakerGarmentDye => {
        const { patternId, ...channels } = values.get(groups[i]!)!
        const original = base.dyes[i]!
        if (patternId === undefined) return { ...original, ...channels }
        if (patternId === 0) return channels
        const image = images!.get(patternId)!
        return {
          ...channels,
          pattern: { image, scaleOffset: original.pattern?.scaleOffset ?? [1, 1, 0, 0] },
        }
      }
      return { ...base, dyes: [dye(0), dye(1), dye(2)] }
    }
    const surfaces = model.surfaces.slice()
    surfaces[surface] = { ...original, garment: { ...garment, base: paint(current) } }
    resolved[mesh] = { ...model, surfaces }
    return (renderer: Renderer, next: Colors) => {
      if (!groups.some((id) => current.get(id) !== next.get(id))) return false
      renderer.updateGarment(mesh, paint(next), surface)
      return true
    }
  })
  return {
    fields: colors.fields,
    patterns: colors.patterns,
    meshes: resolved,
    apply(renderer: Renderer) {
      const next = colors.select(workspace)
      if (current === next) return false
      let changed = false
      for (const refresh of updates) if (refresh(renderer, next)) changed = true
      current = next
      return changed
    },
  }
}
