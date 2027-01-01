import type { KKProfile } from '../assets/kkProfile'
import type { PrefabLine } from '../assets/lineRenderer'
import type { WardrobeBehaviour } from '../assets/wardrobeControllers'
import { evaluateGarmentOptions, type GarmentOptions } from './garmentOptions'
import { assignWardrobeWeights, type MakerBoneList } from './wardrobeBones'
import type { PrefabPart, PrefabScene } from './unity'

const implantPlugin = 'com.rclcircuit.bepinex.modboneimplantor'

interface BindingIssue {
  readonly index: number
  readonly source: WardrobeBehaviour
  readonly reason: 'missing' | 'ambiguous' | 'version' | 'opaque' | 'unresolved' | 'unsupported'
}

type Scene = PrefabScene & {
  readonly behaviours: readonly WardrobeBehaviour[]
  readonly lines: readonly PrefabLine[]
}
type Clothes = Extract<WardrobeBehaviour['controller'], { kind: 'clothes' }>

function clothesFields(controller: Clothes) {
  if (controller.layout === 'sleeves') return controller.fields
  // KK has no useOpt fields on the live component. Older arrays missing
  // from the file load as null, not as serialized empty vectors.
  const { useOpt01: _, useOpt02: __, ...values } = controller.fields
  return {
    ...values,
    rendNormal03: null,
    exRendEmblem01: null,
    exRendEmblem02: null,
    objSleeves01: null,
    objSleeves02: null,
    objSleeves03: null,
  } as const
}

/** Project a selected prefab onto KK's Maker component layout. Keep the
 * source record and component position even if a plugin is unavailable. */
export function bindMakerWardrobe(scene: Scene, profile?: KKProfile) {
  if (profile && profile.host !== 'Koikatu') throw new Error('Expected a Koikatu Maker profile')
  const parts = new Map<bigint, PrefabPart | PrefabLine>(
    scene.parts.map((p) => [p.rig.rendererId, p]),
  )
  for (const line of scene.lines) parts.set(line.rig.rendererId, line)
  const issues: BindingIssue[] = []
  function part(id: bigint | null) {
    if (id === null) return null
    const target = parts.get(id)
    if (!target) throw new Error('Missing bound wardrobe renderer ' + id)
    return target
  }
  function bind(source: WardrobeBehaviour, index: number) {
    const { controller, script } = source
    function unavailable(reason: BindingIssue['reason']) {
      issues.push({ index, source, reason })
      return null
    }
    const { kind } = controller
    switch (kind) {
      case 'opaque':
        if (
          script.kind === 'local' &&
          script.assembly === 'Assembly-CSharp.dll' &&
          script.namespace === '' &&
          script.className === 'DynamicBone'
        ) {
          // Its type is present in KK. This binding does not simulate physics.
          issues.push({ index, source, reason: kind })
          return { kind, source, fields: null } as const
        }
        return unavailable(kind)
      case 'unresolved':
      case 'unsupported':
        return unavailable(kind)
      case 'implant': {
        const plugin = profile?.plugins.get(implantPlugin)
        if (plugin?.location !== 'present') return unavailable(plugin?.location ?? 'missing')
        if (plugin.version !== '1.1.2') return unavailable('version')
        return { kind, source, fields: controller.fields } as const
      }
      case 'clothes': {
        const fields = clothesFields(controller)
        const renderers = {
          rendNormal01: fields.rendNormal01.map(part),
          rendNormal02: fields.rendNormal02.map(part),
          rendNormal03: fields.rendNormal03?.map(part) ?? null,
          rendAlpha01: fields.rendAlpha01.map(part),
          rendAlpha02: fields.rendAlpha02.map(part),
          rendAccessory: part(fields.rendAccessory),
          rendEmblem01: part(fields.rendEmblem01),
          rendEmblem02: part(fields.rendEmblem02),
          exRendEmblem01: fields.exRendEmblem01?.map(part) ?? null,
          exRendEmblem02: fields.exRendEmblem02?.map(part) ?? null,
        }
        return { kind, source, fields, renderers } as const
      }
      case 'accessory': {
        const fields =
          controller.layout === 'outline'
            ? controller.fields
            : { ...controller.fields, noOutline: false }
        const renderers = {
          rendNormal: fields.rendNormal.map(part),
          rendAlpha: fields.rendAlpha.map(part),
          rendHair: fields.rendHair.map(part),
        }
        return { kind, source, fields, renderers } as const
      }
      case 'hair': {
        const { fields } = controller
        const renderers = {
          rendHair: fields.rendHair.map(part),
          rendAccessory: fields.rendAccessory.map(part),
        }
        return { kind, source, fields, renderers } as const
      }
    }
  }
  const components = scene.behaviours.map(bind)
  const byId = new Map(components.flatMap((c) => (c ? [[c.source.pathId, c] as const] : [])))
  function options(controller: bigint, clothes: GarmentOptions, slot: number) {
    const component = byId.get(controller)
    if (component?.kind !== 'clothes') throw new Error('Expected a bound clothing controller')
    return evaluateGarmentOptions(scene, component.fields, clothes, slot)
  }
  const processes = components.flatMap((component) => {
    if (component?.kind !== 'implant') return []
    const { transformId, pathId } = component.source
    const node = scene.hierarchy.nodes.get(transformId)!
    // GetComponentsInChildren includes the root and ignores Behaviour.enabled.
    return node.parent === null || node.activeInHierarchy ? [{ pathId, ...component.fields }] : []
  })
  const assignWeights = (target: MakerBoneList, firstNode?: number) =>
    assignWardrobeWeights(scene, target, processes, firstNode)
  return { components, issues, options, assignWeights } as const
}
