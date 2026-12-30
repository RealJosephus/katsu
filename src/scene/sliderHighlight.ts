import type { SliderHighlight } from '../formats/kk/sliderHighlight'
import type { MakerMesh } from '../gpu/maker'

export interface HighlightSelection {
  readonly color: SliderHighlight['color']
  /** Ordered local node IDs. Repeated links contribute more than once. */
  readonly targets: readonly number[]
}

/** Index influences in renderer slot order, then accumulate in plugin
 * target order. Truncation to Color32 makes the last float32 bit visible. */
export function highlightWeights(mesh: Pick<MakerMesh, 'bones' | 'weights' | 'joints'>) {
  const rows = new Map<number, number[]>()
  for (const [index, weight] of mesh.weights.entries()) {
    if (!weight) continue
    const bone = mesh.bones[mesh.joints[index]!]
    if (bone === undefined || bone < 0) throw new Error('Unbound highlight influence')
    const offsets = rows.get(bone) ?? []
    offsets.push(index)
    rows.set(bone, offsets)
  }
  const intensity = new Float32Array(mesh.weights.length / 4)
  const colors = new Uint8Array(mesh.weights.length)
  return ({ targets, color }: HighlightSelection) => {
    intensity.fill(0)
    let found = false
    for (const node of targets) {
      for (const i of rows.get(node) ?? []) {
        const vertex = i >> 2
        intensity[vertex] = intensity[vertex]! + mesh.weights[i]!
        found = true
      }
    }
    if (!found) return
    for (const [i, weight] of intensity.entries()) {
      const t = Math.max(0, Math.min(1, weight))
      for (let j = 0; j < 3; j++)
        colors[4 * i + j] = Math.trunc(Math.fround(Math.fround(t * color[j]!) * 255))
      colors[4 * i + 3] = 255
    }
    return colors
  }
}
