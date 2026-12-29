import type { BlendShapes } from '../assets/mesh'
import type { TransformNode } from '../assets/transforms'
import type { Drawable } from '../gpu/viewport'

/** Linear target deltas, in vertex order or addressed by a sparse vertex list. */
export interface LinearTargets {
  readonly channels: readonly {
    readonly name: string
    readonly indices?: Uint32Array
    readonly positions?: Float32Array
    readonly normals?: Float32Array
  }[]
}

/** One source instance. All node and renderer IDs are local to this instance. */
export interface GeometryPart {
  readonly primitive?: number
  readonly mesh: Drawable & {
    readonly vertexCount: number
    readonly name: string
    readonly blendShapes: BlendShapes | LinearTargets
  }
  readonly rig: {
    readonly rendererId: bigint
    readonly meshId: bigint
    readonly transformId: bigint
    readonly materials: readonly (bigint | null)[]
    readonly blendShapeWeights: Float32Array
    readonly bones: readonly (bigint | null)[]
    readonly nodes: ReadonlyMap<bigint, TransformNode>
    readonly world: Float32Array
  }
  readonly slots: readonly number[]
}
export interface GeometryScene {
  readonly parts: readonly GeometryPart[]
}

/** Mesh accessors and skin data can be shared by multiple nodes and primitives. */
export function linearTransfers(scene: GeometryScene) {
  const buffers = new Set<ArrayBuffer>()
  for (const { mesh, rig } of scene.parts) {
    const fields: ArrayBufferView[] = [
      mesh.positions,
      mesh.normals,
      mesh.weights,
      mesh.joints,
      mesh.indices,
      mesh.inverseBind,
      rig.world,
      rig.blendShapeWeights,
    ]
    if (mesh.deforms) fields.push(mesh.deforms)
    if (mesh.sdef) fields.push(mesh.sdef.c, mesh.sdef.r0, mesh.sdef.r1)
    for (const target of mesh.blendShapes.channels) {
      if ('indices' in target && target.indices) fields.push(target.indices)
      if ('positions' in target && target.positions) fields.push(target.positions)
      if ('normals' in target && target.normals) fields.push(target.normals)
    }
    for (const view of fields) if (view.buffer instanceof ArrayBuffer) buffers.add(view.buffer)
  }
  return [...buffers]
}
