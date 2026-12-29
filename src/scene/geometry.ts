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
