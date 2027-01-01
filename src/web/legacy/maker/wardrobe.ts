import type { WardrobeRegistration } from '../../../assets/wardrobeIndex'
import { wardrobeWeightTarget } from '../../../formats/kk/wardrobeDetail'
import { garmentRegistration } from '../../../formats/kk/wardrobeGarment'
import { wardrobeLayer, type WardrobeLayer } from '../../../scene/wardrobeLayer'
import type { WardrobeMaskBinding } from '../../../scene/wardrobeMasks'
import type { MakerBoneList } from '../../../scene/wardrobeBones'
import { mountWardrobe, type WardrobeMount } from '../../../scene/wardrobeMount'
import { materialTextureRef } from '../../../assets/materialTexture'
import type { BundleObjectRef } from '../../../assets/bundleObject'
import {
  wardrobeTexture,
  type WardrobeMember,
  type WardrobeTarget,
  type WardrobeUsage,
} from '../../../assets/wardrobePackage'
import {
  WardrobeSources,
  type WardrobeLookup,
  type WardrobeOptions,
  type WardrobeProvider,
  type WardrobeSelection,
} from '../../../assets/wardrobeSources'
import type { Asset } from '../../../document/workspace'
import { assertOrigin } from '../../../io/source'
import type { KKProfile } from '../../../assets/kkProfile'
import { bindMakerWardrobe } from '../../../scene/wardrobeBinding'
import { run } from '../../client'

type Usage = 'main' | 'thumbnail'

export async function loadMakerWardrobePackage(asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted()
  if (asset.format !== 'zip') throw new Error('Select a wardrobe package')
  const { pack } = await run({ kind: 'makerWardrobePackage', source: asset.source }, signal)
  signal.throwIfAborted()
  return pack
}

/** Open only the selected entry. A registration can still refer to an external
 * bundle. Such a target must not borrow a same-named local asset. */
export async function loadMakerWardrobeResource(
  asset: Asset,
  registration: WardrobeRegistration,
  usage: Usage,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (asset.format !== 'zip') throw new Error('Select a wardrobe package')
  const { source } = asset
  assertOrigin(source, registration.source)
  assertOrigin(source, registration.table.record)
  const target = registration.row[usage]
  const { member } = target
  if (!member) throw new Error(target.issue ?? 'Missing wardrobe member')
  if (member.kind === 'image') {
    assertOrigin(source, member.record)
    const { image } = await run({ kind: 'makerWardrobeImage', source, member }, signal)
    signal.throwIfAborted()
    return { kind: 'image' as const, image, target }
  }
  const bundle = await openBundle(asset, member, signal)
  return { kind: 'bundle' as const, bundle, target }
}

async function openBundle(asset: Asset, member: WardrobeMember, signal: AbortSignal) {
  const { source, inspection } = asset
  const { ordinal, offset, record, path } = member
  assertOrigin(source, record)
  const { asset: bundle } = await run(
    { kind: 'member', source, inspection, ordinal, offset, record, path },
    signal,
  )
  signal.throwIfAborted()
  if (bundle.format !== 'unity') throw new Error('Expected wardrobe Unity bundle')
  return bundle
}

export async function loadMakerWardrobeTexture(
  asset: Asset,
  registration: WardrobeRegistration,
  usage: Usage,
  compressed: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (!wardrobeTexture(registration.table.category, usage))
    throw new Error('Expected a pattern or emblem texture')
  const resource = await loadMakerWardrobeResource(asset, registration, usage, signal)
  if (resource.kind === 'image') return resource
  return decodeTexture(resource.bundle, resource.target, compressed, signal)
}

async function decodeTexture(
  bundle: Asset,
  target: WardrobeTarget,
  compressed: boolean,
  signal: AbortSignal,
  selection?: BundleObjectRef,
  sampling?: 'kkMask',
) {
  const { object } = await run(
    {
      kind: 'makerWardrobeTexture',
      source: bundle.source,
      name: target.asset,
      compressed,
      ...(sampling && { sampling }),
      ...(selection && { selection }),
    },
    signal,
  )
  signal.throwIfAborted()
  return { kind: 'texture' as const, target, object }
}

export async function loadMakerReferences(asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted()
  const { format, source } = asset
  if (format !== 'card' && format !== 'outfit') throw new Error('Select a character or outfit')
  const { resolvers } = await run({ kind: 'makerReferences', format, source }, signal)
  signal.throwIfAborted()
  return resolvers
}

/** Inspect the saved wardrobe. Live dye and pattern overrides belong to the workspace. */
export async function loadMakerWardrobe(asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted()
  const { format, source } = asset
  if (format !== 'card' && format !== 'outfit') throw new Error('Select a character or outfit')
  const { wardrobe } = await run({ kind: 'makerWardrobe', format, source }, signal)
  signal.throwIfAborted()
  return wardrobe
}

/** Bind only explicitly selected snapshots. Base files carry their library
 * paths, not just filenames. Rebuild this set after a library change. */
export function createMakerWardrobeSources(
  packages: readonly Asset[],
  base: readonly { path: string; asset: Asset }[],
  options: WardrobeOptions = {},
) {
  const assets = new Map<string, Asset>()
  const registrations = new WeakMap<WardrobeLayer, WardrobeRegistration>()
  const archives = packages.map((asset) => {
    if (asset.format !== 'zip' || !asset.members || !asset.manifest)
      throw new Error('Select a wardrobe package with a manifest')
    const source = asset.manifest.package
    assertOrigin(asset.source, source)
    assets.set(source.token, asset)
    return { source, members: asset.members }
  })
  const files = base.map(({ path, asset }) => {
    if (asset.format !== 'unity') throw new Error('Expected base Unity bundle')
    assets.set(asset.source.token, asset)
    return { path, source: asset.source }
  })
  function selected({ source }: WardrobeProvider) {
    const asset = assets.get(source.token)!
    assertOrigin(asset.source, source)
    return asset
  }
  async function bundleFor(provider: WardrobeProvider, signal: AbortSignal) {
    const asset = selected(provider)
    return provider.member ? openBundle(asset, provider.member, signal) : asset
  }
  const sources = new WardrobeSources(
    archives,
    files,
    async (provider, signal) => {
      const { source } = await bundleFor(provider, signal)
      const { directory } = await run({ kind: 'bundleExports', source }, signal)
      return directory
    },
    options,
  )

  async function open(
    registration: WardrobeRegistration,
    usage: WardrobeUsage,
    signal: AbortSignal,
    selection?: WardrobeSelection,
  ) {
    const result = await sources.resolve(registration, usage, signal, selection)
    return openResolved(result, signal)
  }

  async function openResolved(result: WardrobeLookup, signal: AbortSignal) {
    signal.throwIfAborted()
    if (result.status !== 'resolved' || !result.target)
      throw new Error(
        result.failures[0]?.message ?? 'Wardrobe resource ' + result.status + ': ' + result.path,
      )
    const binding = result.candidates[0]!
    const { provider } = binding
    const target = result.target
    if (binding.kind === 'image') {
      const { source } = selected(provider)
      const { image } = await run(
        { kind: 'makerWardrobeImage', source, member: provider.member! },
        signal,
      )
      signal.throwIfAborted()
      return { kind: 'image' as const, binding, target, image }
    }
    const bundle = await bundleFor(provider, signal)
    signal.throwIfAborted()
    return {
      kind: 'bundle' as const,
      binding,
      target,
      bundle,
      assetName: result.assetName,
      defaultSlot: result.defaultSlot,
    }
  }

  async function texture(
    registration: WardrobeRegistration,
    usage: WardrobeUsage,
    compressed: boolean,
    signal: AbortSignal,
    selection?: WardrobeSelection,
  ) {
    if (!wardrobeTexture(registration.table.category, usage))
      throw new Error('Expected a wardrobe texture')
    const result = await sources.resolve(registration, usage, signal, selection)
    return readTexture(result, usage, compressed, signal)
  }

  /** A missing supplier or a zero mask clears the material. An unresolved
   * nonzero request must be handled before replacing the previous outfit. */
  async function mask(
    binding: WardrobeMaskBinding,
    compressed: boolean,
    signal: AbortSignal,
    selection?: WardrobeSelection,
  ) {
    signal.throwIfAborted()
    if (!binding.supplier) return null
    const registration = registrations.get(binding.supplier)
    if (!registration) throw new Error('Wardrobe mask belongs to a different source set')
    const result = await sources.resolve(registration, binding.usage, signal, selection)
    signal.throwIfAborted()
    if (result.status === 'suppressed') return null
    return readTexture(result, binding.usage, compressed, signal)
  }

  async function readTexture(
    result: WardrobeLookup,
    usage: WardrobeUsage,
    compressed: boolean,
    signal: AbortSignal,
  ) {
    const resource = await openResolved(result, signal)
    if (resource.kind === 'image') return resource
    const { binding, target, bundle } = resource
    const { ordinal, key, pathId } = binding
    const decoded = await decodeTexture(
      bundle,
      target,
      compressed,
      signal,
      { ordinal, key, pathId },
      usage === 'main' || usage === 'thumbnail' ? undefined : 'kkMask',
    )
    if (decoded.object.key !== binding.key || decoded.object.pathId !== binding.pathId)
      throw new Error('Wardrobe texture binding changed')
    return { ...decoded, binding }
  }

  async function prefab(
    registration: WardrobeRegistration,
    signal: AbortSignal,
    selection?: WardrobeSelection,
  ) {
    signal.throwIfAborted()
    if (wardrobeTexture(registration.table.category, 'main'))
      throw new Error('Expected a wardrobe prefab')
    const resource = await open(registration, 'main', signal, selection)
    if (resource.kind !== 'bundle' || resource.binding.classId !== 1)
      throw new Error('Expected a wardrobe GameObject')
    const { table, row } = registration
    const weights = wardrobeWeightTarget(table.category, table.columns, row.fields)
    const { ordinal, key, pathId } = resource.binding
    const { scene } = await run(
      {
        kind: 'makerWardrobePrefab',
        source: resource.bundle.source,
        name: resource.assetName,
        selection: { ordinal, key, pathId },
      },
      signal,
    )
    signal.throwIfAborted()
    const source = resource.bundle.source
    // Keep subsequent reads on this exact member snapshot. Each request
    // rechecks the saved slot and texture before decoding the next levels.
    function materialTexture(materialId: bigint, slot: number) {
      const material = scene.materials.get(materialId)
      if (!material) throw new Error('Material is not in this wardrobe prefab')
      const selection = materialTextureRef(material, slot)
      return async (firstLevel: number, compressed: boolean, signal: AbortSignal) => {
        const { object } = await run(
          { kind: 'makerMaterialTexture', source, selection, firstLevel, compressed },
          signal,
        )
        signal.throwIfAborted()
        return object
      }
    }
    const bind = (profile: KKProfile | undefined = options.profile) =>
      bindMakerWardrobe(scene, profile)
    let binding: ReturnType<typeof bind> | undefined
    const selectedBinding = () => (binding ??= bind())
    /** Select KK's skin assignment path independently of attachment offsets. */
    function assign(skeletons: { body?: MakerBoneList; head?: MakerBoneList }, firstNode?: number) {
      if (weights === 'local')
        return { kind: weights, retained: scene.parts, lines: scene.lines } as const
      const target = skeletons[weights]
      if (target?.kind !== weights) throw new Error('Expected Maker ' + weights + ' skeleton')
      const result = selectedBinding().assignWeights(target, firstNode)
      const lines = scene.lines.filter((line) => !result.removed.has(line.rig.transformId))
      return { kind: weights, ...result, lines } as const
    }
    function mount(
      host: WardrobeMount & { body?: MakerBoneList; head?: MakerBoneList; runtimeId?: number },
    ) {
      const assignment = assign(host, host.firstNode)
      const instance = mountWardrobe(
        scene,
        table.category,
        table.columns,
        row.fields,
        host,
        assignment.kind === 'local' ? undefined : assignment,
      )
      const garment =
        weights !== 'body'
          ? null
          : resource.defaultSlot === 0
            ? garmentRegistration(table.category, ['StateType'], ['3'], 0)
            : garmentRegistration(table.category, table.columns, row.fields, host.runtimeId)
      const controller =
        garment &&
        selectedBinding().components.find(
          (c) => c?.kind === 'clothes' && c.source.transformId === scene.hierarchy.roots[0],
        )
      const layer = wardrobeLayer(
        scene,
        instance,
        garment,
        controller?.kind === 'clothes' ? controller.fields : undefined,
      )
      registrations.set(layer, registration)
      return { ...instance, assignment, layer }
    }
    return { ...resource, scene, materialTexture, bind, weights, assign, mount }
  }
  return { resolve: sources.resolve.bind(sources), open, texture, mask, prefab }
}
