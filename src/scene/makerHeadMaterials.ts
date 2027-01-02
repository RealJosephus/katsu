import { openSerializedBundle } from '../assets/bundleObject'
import { readMaterialSet, type ShaderDeclaration, type UnityMaterial } from '../assets/material'
import {
  makerMipLayout,
  readMakerMipWindow,
  type ExpandMakerTexture,
  type MakerMipWindow,
} from '../assets/makerTextures'
import { readObjectFields } from '../assets/objectFields'
import type { UnityDecoder } from '../assets/unity'
import { maxWindow, type ByteSource } from '../io/source'
import type { readLinkedSkinPrefab } from './unity'

type Bundle = Awaited<ReturnType<typeof openSerializedBundle>>
type Parts = Awaited<ReturnType<typeof readLinkedSkinPrefab>>['parts']

export interface HeadMaterialInputs {
  readonly dependencies: readonly ByteSource[]
  readonly compressed: boolean
  readonly expand: ExpandMakerTexture
}

export interface HeadMaterial {
  /** CAB owner when resolved from a renderer's material pointer. */
  readonly archive?: string
  readonly material: UnityMaterial
  readonly shader: ShaderDeclaration
  /** One entry per saved texture property, including unassigned slots. */
  readonly images: readonly (MakerMipWindow | null)[]
}

function identifier(path: string) {
  // The directory spells the prefix CAB-, while the PPtr table uses cab-.
  if (!/^cab-[0-9a-f]{32}$/i.test(path)) throw new Error('Invalid Maker head bundle identifier')
  return path.toLowerCase()
}

export function makerMaterialArchive(path: string) {
  const match = /^archive:\/([^/]+)\/([^/]+)$/.exec(path)
  if (!match || identifier(match[1]!) !== identifier(match[2]!))
    throw new Error('Invalid Maker head archive reference')
  return identifier(match[1]!)
}

function owner(bundle: Bundle) {
  return identifier(bundle.tree.files[bundle.ordinal]!.path)
}

/** A material and its textures can be in three different serialized files.
 * Follow the exact object references, never a basename or a global PathID. */
export async function readMakerHeadMaterials(
  head: Bundle,
  parts: Parts,
  inputs: HeadMaterialInputs,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  if (inputs.dependencies.length > 8) throw new RangeError('Too many Maker head dependencies')
  const files = new Map([[owner(head), head]])
  const opened: Bundle[] = []
  function resolve(path: string) {
    const file = files.get(makerMaterialArchive(path))
    if (!file) throw new Error('Missing Maker head dependency: ' + path)
    return file
  }
  try {
    for (const source of inputs.dependencies) {
      signal?.throwIfAborted()
      const bundle = await openSerializedBundle(source, decode, signal)
      opened.push(bundle)
      const key = owner(bundle)
      if (files.has(key)) throw new Error('Ambiguous Maker head dependency: ' + key)
      files.set(key, bundle)
    }

    const groups = new Map<Bundle, Set<bigint>>()
    let slots = 0
    const bindings = parts.map(({ rig }) => {
      if (!rig.materials.length || (slots += rig.materials.length) > 64)
        throw new Error('Invalid Maker head material count')
      const links = rig.materials.map((link) => {
        if (link === null) throw new Error('Missing Maker head material')
        const file = typeof link === 'bigint' ? head : resolve(link.external.path)
        const id = typeof link === 'bigint' ? link : link.pathId
        const ids = groups.get(file) ?? new Set<bigint>()
        ids.add(id)
        groups.set(file, ids)
        return { file, id }
      })
      return { renderer: rig.rendererId, links }
    })

    const images = new Map<Bundle, Map<bigint, MakerMipWindow>>()
    let budget = maxWindow
    async function image(file: Bundle, id: bigint) {
      const known = images.get(file) ?? new Map<bigint, MakerMipWindow>()
      const previous = known.get(id)
      if (previous) return previous
      if (file.file.objects.get(id)?.classId !== 28)
        throw new Error('Expected Maker head Texture2D')
      const fields = await readObjectFields(file.stream, file.file, id, signal, 'image data')
      const size = makerMipLayout(
        fields.int('m_Width'),
        fields.int('m_Height'),
        fields.int('m_MipCount'),
        'rgba8',
      )
      budget -= Math.max(fields.binary?.length ?? 0, size.bytes)
      if (budget < 0) throw new RangeError('Maker head texture budget exceeded')
      const result = await readMakerMipWindow(
        file.stream,
        fields,
        0,
        inputs.compressed,
        inputs.expand,
        signal,
      )
      if (result.nextLevel !== null) throw new Error('Incomplete Maker head texture')
      known.set(id, result)
      images.set(file, known)
      return result
    }

    const resolved = new Map<Bundle, Map<bigint, HeadMaterial>>()
    for (const [bundle, ids] of groups) {
      const { materials, shaders } = await readMaterialSet(bundle.stream, bundle.file, ids, signal)
      const entries = new Map<bigint, HeadMaterial>()
      for (const [id, material] of materials) {
        const shader = shaders.get(material.shader.pathId)
        if (!shader || material.shader.kind !== 'local')
          throw new Error('Unresolved Maker head shader')
        const maps: (MakerMipWindow | null)[] = []
        for (const {
          value: { texture },
        } of material.textures) {
          if (texture.kind === 'missing') throw new Error('Missing Maker head texture')
          const source = texture.external ? resolve(texture.external.path) : bundle
          maps.push(texture.kind === 'null' ? null : await image(source, texture.pathId))
        }
        entries.set(id, { archive: owner(bundle), material, shader, images: maps })
      }
      resolved.set(bundle, entries)
    }
    signal?.throwIfAborted()
    return new Map(
      bindings.map(({ renderer, links }) => [
        renderer,
        links.map(({ file, id }) => resolved.get(file)!.get(id)!),
      ]),
    )
  } finally {
    for (const bundle of opened) bundle.stream.clearCache()
  }
}
