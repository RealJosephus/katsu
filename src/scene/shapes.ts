import type { BlendShapes } from '../assets/mesh'

type Knot = { weight: number; frame: number | null }

/** Include the undeformed mesh at weight zero. Never clamp a signed contribution. */
function curve(shapes: BlendShapes, channel: number) {
  const { frameCount, frameIndex } = shapes.channels[channel]!
  const knots: Knot[] = []
  for (let i = frameIndex; i < frameIndex + frameCount; i++) {
    const weight = shapes.fullWeights[i]!
    if (!Number.isFinite(weight) || (knots.length && knots.at(-1)!.weight >= weight))
      throw new Error('Unordered blend shape frames in channel ' + channel)
    knots.push({ weight, frame: i })
  }
  if (!knots.some((k) => k.weight === 0)) {
    const at = knots.findIndex((k) => k.weight > 0)
    knots.splice(at < 0 ? knots.length : at, 0, { weight: 0, frame: null })
  }
  if (knots.length < 2) throw new Error('Missing blend shape weight interval in channel ' + channel)
  return knots
}

/** Keep the sparse channels until all their local contributions are known. */
export function shapeEvaluator(vertexCount: number, shapes: BlendShapes) {
  const curves = shapes.channels.map((_, i) => curve(shapes, i))
  return (weights: Float32Array) => {
    if (weights.length > curves.length) throw new Error('Unexpected blend shape weights')
    let delta: Float32Array | undefined
    let normalDelta: Float32Array | undefined

    function accumulate(frame: number | null, amount: number) {
      if (frame === null || !amount) return
      const { firstVertex, vertexCount: count, hasNormals } = shapes.frames[frame]!
      if (!count) return
      delta ??= new Float32Array(vertexCount * 3)
      if (hasNormals) normalDelta ??= new Float32Array(vertexCount * 3)
      for (let i = firstVertex; i < firstVertex + count; i++) {
        const base = shapes.indices[i]! * 3
        for (let c = 0; c < 3; c++) {
          const index = base + c
          delta[index] = delta[index]! + amount * shapes.positions[i * 3 + c]!
          if (hasNormals)
            normalDelta![index] = normalDelta![index]! + amount * shapes.normals[i * 3 + c]!
        }
      }
    }

    for (const [i, knots] of curves.entries()) {
      const weight = weights[i] ?? 0
      if (!Number.isFinite(weight)) throw new Error('Invalid blend shape weight ' + i)
      let right = 1
      while (right < knots.length - 1 && knots[right]!.weight < weight) right++
      const low = knots[right - 1]!,
        high = knots[right]!
      const factor = (weight - low.weight) / (high.weight - low.weight)
      accumulate(low.frame, 1 - factor)
      accumulate(high.frame, factor)
    }
    return { ...(delta && { delta }), ...(normalDelta && { normalDelta }) }
  }
}
