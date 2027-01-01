import { bindSkinLighting } from '../../../document/makerSkinLighting'
import type { Asset, Workspace } from '../../../document/workspace'
import type { MakerMesh, createMakerRenderer } from '../../../gpu/maker'
import { bindDetailOptions, type MakerSkinDetails } from './skinDetails'

type Renderer = Pick<
  Awaited<ReturnType<typeof createMakerRenderer>>,
  'updateSkinLighting' | 'updateSkinDetail'
>

/** Match the actual skin recipes, independently of mesh order and names.
 * The line switch on the body panel does not affect the face. */
export function bindPreviewSkinLighting(
  asset: Asset,
  workspace: Workspace,
  meshes: readonly MakerMesh[],
  options?: MakerSkinDetails,
) {
  const binding = bindSkinLighting(asset)
  const details = options && bindDetailOptions(asset, workspace, options)
  let applied: ReturnType<NonNullable<typeof details>['select']> | undefined
  let current = binding.select(workspace)
  const targets = new Map<
    keyof typeof current,
    { slot: number; index: number; lineStrength: number }
  >()
  const resolved = meshes.map((mesh, slot) => {
    if (!mesh.surfaces.some((surface) => surface.skin)) return mesh
    const surfaces = mesh.surfaces.map((surface, index) => {
      const skin = surface.skin
      if (!skin) return surface
      const kind = skin.base?.kind
      if (!kind || targets.has(kind)) throw new Error('Unresolved Maker skin lighting target')
      targets.set(kind, { slot, index, lineStrength: skin.lineStrength })
      return { ...surface, skin: { ...skin, ...current[kind] } }
    })
    return { ...mesh, surfaces }
  })
  if (!targets.has('face') || !targets.has('body'))
    throw new Error('Incomplete Maker skin lighting targets')
  return {
    fields: binding.fields,
    details: details?.controls,
    meshes: resolved,
    apply(renderer: Renderer) {
      const next = binding.select(workspace)
      const selected = details?.select()
      let changed = false
      for (const [kind, { slot, index, lineStrength }] of targets) {
        if (selected && applied?.[kind] !== selected[kind]) {
          renderer.updateSkinDetail(slot, selected[kind], index)
          changed = true
        }
        const from = current[kind],
          to = next[kind]
        if (
          from.detailScale === to.detailScale &&
          from.specularPower === to.specularPower &&
          (kind === 'face' || current.body.lineStrength === next.body.lineStrength)
        )
          continue
        renderer.updateSkinLighting(slot, { lineStrength, ...to }, index)
        changed = true
      }
      current = next
      applied = selected
      return changed
    },
  }
}
