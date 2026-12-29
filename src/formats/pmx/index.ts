import { PmxReader } from './reader'
import { readSurface } from './surface'
import { readSkeleton } from './skeleton'
import { readMorphs } from './morphs'
import { readPhysics } from './physics'

/** Parse a native PMX model. Positions, winding, indices and names remain in source order. */
export function readPmx(bytes: Uint8Array) {
  const r = new PmxReader(bytes)
  const surface = readSurface(r)
  const skeleton = readSkeleton(r)
  for (const [index, m] of surface.materials.entries()) {
    const references = [m.textureIndex, m.sphereTextureIndex]
    if (!m.sharedToon) references.push(m.toonIndex)
    for (const id of references)
      r.check(
        id >= -1 && id < surface.textures.length,
        'Missing texture ' + id + ' at material ' + index,
      )
  }
  for (let i = 0; i < surface.joints.length; i++) {
    const joint = surface.joints[i]!
    if (surface.weights[i] !== 0 && (joint < 0 || joint >= skeleton.bones.length))
      r.fail('Missing weighted bone ' + joint + ' at vertex ' + Math.floor(i / 4))
  }
  const limits = {
    vertices: surface.vertexCount,
    bones: skeleton.bones.length,
    materials: surface.materials.length,
  }
  const morphs = readMorphs(r, limits)
  const physics = readPhysics(r, limits)
  for (const morph of morphs.morphs) {
    if (morph.type !== 10) continue
    for (const entry of morph.entries)
      r.check(
        entry.rigid >= 0 && entry.rigid < physics.rigids.length,
        'Missing impulse rigid body ' + entry.rigid,
      )
  }
  return {
    version: r.version,
    extraGlobals: r.extraGlobals,
    encoding: r.encoding,
    widths: r.widths,
    ...surface,
    ...skeleton,
    ...morphs,
    ...physics,
    tail: { offset: r.offset, length: r.remaining },
  }
}
export type PmxModel = ReturnType<typeof readPmx>
