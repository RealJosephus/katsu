import { bindSkinColors } from '../../../document/makerSkinColors'
import type { Asset, Workspace } from '../../../document/workspace'
import type { MakerMesh, createMakerRenderer } from '../../../gpu/maker'

type Renderer = Pick<
  Awaited<ReturnType<typeof createMakerRenderer>>,
  'updateSkin' | 'updateEyelineShadow'
>

/** Resolve the live card before the first upload. A face, body and the
 * secondary upper eyeline material are all affected by primary skin color. */
export function bindPreviewSkin(asset: Asset, workspace: Workspace, meshes: readonly MakerMesh[]) {
  const binding = bindSkinColors(asset)
  let current = binding.select(workspace)
  type Colors = typeof current
  const update: ((renderer: Renderer, next: Colors) => boolean)[] = []
  const found = new Set<string>()
  function requireUnique(key: string) {
    if (found.has(key)) throw new Error('Ambiguous Maker skin material')
    found.add(key)
  }
  const resolved = meshes.map((mesh, slot) => {
    if (!mesh.surfaces.some((s) => s.skin?.base || s.layer === 'eyelineShadow')) return mesh
    const surfaces = mesh.surfaces.map((surface, index) => {
      if (surface.layer === 'eyelineShadow') {
        requireUnique(surface.layer)
        update.push((renderer, next) => {
          if (next.skinMainColor === current.skinMainColor) return false
          renderer.updateEyelineShadow(slot, next.skinMainColor)
          return true
        })
        return { ...surface, tint: current.skinMainColor }
      }
      const skin = surface.skin
      const base = skin?.base
      if (!base) return surface
      requireUnique(base.kind)
      const paint = (colors: Colors) => {
        const primary = colors.skinMainColor,
          secondary = colors.skinSubColor
        return base.kind === 'body'
          ? {
              ...base,
              primary,
              secondary,
              tanColor: colors.sunburnColor,
              nailColor: colors.nailColor,
            }
          : { ...base, primary, secondary }
      }
      update.push((renderer, next) => {
        if (
          next.skinMainColor !== current.skinMainColor ||
          next.skinSubColor !== current.skinSubColor ||
          (base.kind === 'body' &&
            (next.nailColor !== current.nailColor ||
              (base.tan && next.sunburnColor !== current.sunburnColor)))
        ) {
          renderer.updateSkin(slot, paint(next), index)
          return true
        }
        return false
      })
      return { ...surface, skin: { ...skin, base: paint(current) } }
    })
    return { ...mesh, surfaces }
  })
  if (!found.has('face') || !found.has('body') || !found.has('eyelineShadow'))
    throw new Error('Incomplete Maker skin color bindings')
  return {
    fields: binding.fields,
    meshes: resolved,
    apply(renderer: Renderer) {
      const next = binding.select(workspace)
      if (next === current) return false
      let changed = false
      for (const refresh of update) if (refresh(renderer, next)) changed = true
      current = next
      return changed
    },
  }
}
