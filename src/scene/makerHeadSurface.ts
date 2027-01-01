import type { MakerSurface } from '../gpu/maker'
import { linearMakerChannel } from './makerColor'
import type { HeadMaterial } from './makerHeadMaterials'
import type { mountMakerHead } from './makerHeadMount'

export type MountedHead = ReturnType<typeof mountMakerHead>
type Tint = MakerSurface['tint']

export function linearHeadColor([r, g, b, a]: Tint): Tint {
  const values: Tint = [linearMakerChannel(r), linearMakerChannel(g), linearMakerChannel(b), a]
  if (values.some((v) => !Number.isFinite(Math.fround(v))))
    throw new Error('Invalid Maker head color')
  return values
}

/** Use the saved value only if it resolves to exactly one declaration
 * of the expected type in this material's own shader. */
export function headProperties({ material, shader, images }: HeadMaterial, program: string) {
  const queue = material.queue
  if (
    shader.name !== 'Shader Forge/' + program ||
    queue === null ||
    queue < 0 ||
    queue > 5000 ||
    images.length !== material.textures.length
  )
    throw new Error('Unsupported Maker head material: ' + material.name)
  function saved<T extends { name: string; property: number | string }>(
    items: readonly T[],
    name: string,
    types: readonly number[],
  ) {
    const index = items.findIndex((row) => row.name === name)
    const row = items[index]
    const prop =
      row && typeof row.property === 'number' ? shader.properties[row.property] : undefined
    if (
      !row ||
      !prop ||
      prop.name !== name ||
      !types.includes(prop.type) ||
      items.some((other, i) => i !== index && other.name === name)
    )
      throw new Error('Invalid Maker head property: ' + name)
    return { row, index, prop }
  }
  function vector(name: string, type: 0 | 1) {
    return saved(material.colors, name, [type]).row.value
  }
  function color(name: string) {
    return linearHeadColor(vector(name, 0))
  }
  return {
    queue,
    color,
    rgb(name: string) {
      const [r, g, b] = color(name)
      return [r, g, b] as const
    },
    vector: (name: string) => vector(name, 1),
    scalar(name: string) {
      return saved(material.floats, name, [2, 3]).row.value
    },
    map(name: string) {
      const { row, index, prop } = saved(material.textures, name, [4])
      const image = images[index]
      const { texture, scaleOffset } = row.value
      if (
        prop.dimension !== 2 ||
        image === undefined ||
        (texture.kind === 'null') !== (image === null) ||
        (image &&
          (image.pathId !== texture.pathId || image.firstLevel !== 0 || image.nextLevel !== null))
      )
        throw new Error('Invalid Maker head map: ' + name)
      return { image: image?.texture, scaleOffset, defaultTexture: prop.defaultTexture }
    },
  }
}

/** Resolve by Transform within this mounted prefab. The body can carry
 * another tongue renderer of the same name. Both upper line slots draw
 * the complete triangle range of one submesh. */
export function headPart(
  head: MountedHead,
  name: string,
  slots: number,
  initial: 'active' | 'inactive' = 'active',
) {
  const matches = [...head.renderers.values()].filter((r) => r.node.name === name)
  const match = matches[0]
  if (!match || matches.length !== 1)
    throw new Error('Missing or ambiguous Maker head part: ' + name)
  return checkedFacialPart(match, name, slots, initial)
}

type BoundPart = NonNullable<ReturnType<MountedHead['renderers']['get']>>

export function checkedFacialPart(
  match: Pick<BoundPart, 'geometry' | 'part' | 'node' | 'materials'>,
  name: string,
  slots: number,
  initial: 'active' | 'inactive',
) {
  const { geometry, part, node, materials } = match
  const { mesh, rig } = part
  const section = mesh.submeshes[0]
  if (
    !part.enabled ||
    (initial === 'active' ? !node.activeInHierarchy : node.activeSelf || node.activeInHierarchy) ||
    node.layer !== 10 ||
    node.name !== name ||
    geometry.name !== name ||
    !materials ||
    materials.length !== slots ||
    !rig.shadows ||
    rig.shadows.casting > 1 ||
    !section ||
    mesh.submeshes.length !== 1 ||
    section.topology !== 0 ||
    section.firstIndex !== 0 ||
    section.indexCount !== mesh.indices.length
  )
    throw new Error('Unsupported Maker head part: ' + name)
  return {
    id: rig.rendererId,
    mesh,
    geometry,
    materials,
    indices: Uint32Array.from(mesh.indices),
    shadows: rig.shadows,
  }
}
